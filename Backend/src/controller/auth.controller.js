const userModel = require("../models/user.model");
const adminModel = require("../models/admin.model");
const blacklistModel = require("../models/blacklist_model");
const otpModel = require("../models/otp.model");
const subscriptionModel = require("../models/subscription.model");
const bcrypt = require('bcryptjs');
const JWT = require('jsonwebtoken');
const { isEmailDomainReal } = require("../utils/emailValidator");
const { sendOtpEmail } = require("../services/email.service");
const crypto = require("crypto");
const { supabase, getSupabaseClient } = require("../config/supabase.config");
const {
    blacklistTokenInRedis,
    isTokenBlacklistedInRedis
} = require("../services/redis.service");
const {
    checkAccountLockout,
    recordFailedLoginAttempt,
    recordSuccessfulLogin,
    checkOtpLockout,
    recordFailedOtpAttempt,
    recordSuccessfulOtp
} = require("../services/adminSecurity.service");
const { recordUserActivity } = require("../services/userActivity.service");
const appSettingsService = require("../services/appSettings.service");
const { createSession, revokeSession, isSessionRevoked } = require("../services/session.service");

const cookieOptions = {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
    maxAge: 24 * 60 * 60 * 1000
};

/**
 * Helper to issue JWT with embedded session ID and persist session record
 */
async function issueUserTokenAndSession(user, req, res) {
    const sessionId = `sess_${crypto.randomUUID()}`;
    const token = JWT.sign(
        {
            id: user._id,
            username: user.username,
            plan: user.plan || 'free',
            role: user.role || 'user',
            isAdmin: ['admin', 'super_admin'].includes(user.role),
            sid: sessionId
        },
        process.env.JWT_SECRET,
        { expiresIn: "1d" }
    );

    res.cookie("token", token, cookieOptions);

    try {
        await createSession({
            userId: user._id,
            req,
            token,
            sessionId,
            expiresInMs: 24 * 60 * 60 * 1000
        });
    } catch (sessionErr) {
        console.error('Session creation error in auth controller:', sessionErr.message);
    }

    return token;
}

function handleAuthControllerError(res, err) {
    if (!err) {
        return res.status(400).json({ message: "An invalid authentication request occurred." });
    }

    if (err?.code === 11000) {
        const keyPattern = err.keyPattern || err.keyValue || {};
        const duplicateField = Object.keys(keyPattern)[0] || "field";
        const normalizedField = duplicateField === "emain" ? "email" : duplicateField;

        return res.status(409).json({
            message: `${normalizedField.charAt(0).toUpperCase() + normalizedField.slice(1)} already registered. Please log in or use a different one.`
        });
    }

    if (err?.name === "ValidationError") {
        const messages = err.errors ? Object.values(err.errors).map(e => e.message).join(", ") : err.message;
        return res.status(400).json({
            message: messages || "Invalid input data provided."
        });
    }

    if (err?.name === "CastError") {
        return res.status(400).json({
            message: `Invalid format for field: ${err.path}`
        });
    }

    console.error("[AUTH ERROR]", err);
    return res.status(400).json({
        message: err?.message || "Registration or authentication request failed. Please verify your details."
    });
}

/**
 * @name registerUserController
 * @description expects {username, email, password} req
 * @access public
 */
async function registerUserController(req, res) {
    const { username, email, password } = req.body;
    try {
        // Enforce global platform registration gate
        const appSettings = await appSettingsService.getAppSettings();
        if (appSettings?.newRegistrationEnabled === false) {
            return res.status(403).json({
                success: false,
                message: "New user registrations are currently disabled by system administrators."
            });
        }

        if (!username || !email || !password) {
            return res.status(400).json({
                message: "Provide all details carefully"
            });
        }

        const normalizedEmail = email.trim().toLowerCase();

        const isReal = await isEmailDomainReal(normalizedEmail);
        if (!isReal) {
            return res.status(400).json({
                message: "The email domain does not exist or cannot receive emails."
            });
        }

        const existingUser = await userModel.findOne({
            $or: [{ username }, { email: normalizedEmail }]
        });

        if (existingUser) {
            // If existing user is NOT verified, update credentials and re-send fresh OTP instead of throwing 409
            if (!existingUser.isVerified) {
                // Rate limit check: restrict OTP generation to once every 2 minutes
                const activeOtp = await otpModel.findOne({ email: normalizedEmail });
                if (activeOtp) {
                    const elapsedSeconds = (Date.now() - new Date(activeOtp.createdAt).getTime()) / 1000;
                    const COOLDOWN_PERIOD = 120; // 2 minutes (120 seconds)
                    if (elapsedSeconds < COOLDOWN_PERIOD) {
                        const remaining = Math.ceil(COOLDOWN_PERIOD - elapsedSeconds);
                        return res.status(429).json({
                            message: `Please wait ${remaining} seconds before requesting another verification code.`
                        });
                    }
                }

                const hash = await bcrypt.hash(password, 10);
                existingUser.username = username;
                existingUser.email = normalizedEmail;
                existingUser.password = hash;
                await existingUser.save();

                // Generate 6-digit OTP
                const otp = Math.floor(100000 + Math.random() * 900000).toString();

                // Store OTP directly in DB
                await otpModel.deleteMany({ email: normalizedEmail });
                await otpModel.create({ email: normalizedEmail, otp });

                let sendResult = { success: false, fallbackOtp: process.env.NODE_ENV !== 'production' ? otp : undefined };
                try {
                    sendResult = await sendOtpEmail(normalizedEmail, otp);
                } catch (emailErr) {
                    console.error("Email delivery warning:", emailErr.message);
                }

                return res.status(200).json({
                    message: "Registration initiated! Please check your email for the verification OTP.",
                    email: existingUser.email,
                    requiresOtp: true
                });
            }

            if (existingUser.username === username) {
                return res.status(409).json({
                    message: "Username already registered. Please log in or use a different username."
                });
            } else {
                return res.status(409).json({
                    message: "Email already registered. Please log in to your account."
                });
            }
        }

        const hash = await bcrypt.hash(password, 10);
        const now = new Date();
        const user = await userModel.create({
            username,
            email: normalizedEmail,
            password: hash,
            isVerified: false,
            generationsUsed: 0,
            generationsResetAt: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000) // 30 days
        });

        // Create or update subscription with 30-day billing period (upsert to handle re-registration)
        await subscriptionModel.findOneAndUpdate(
            { userId: user._id },
            {
                plan: 'free',
                status: 'ACTIVE',
                startedAt: now,
                currentPeriodStart: now,
                currentPeriodEnd: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)
            },
            { upsert: true, returnDocument: 'after' }
        );

        // Generate 6-digit OTP
        const otp = Math.floor(100000 + Math.random() * 900000).toString();

        // Store OTP directly in DB
        await otpModel.deleteMany({ email: normalizedEmail });
        await otpModel.create({ email: normalizedEmail, otp });

        // Send Email
        let sendResult = { success: false, fallbackOtp: process.env.NODE_ENV !== 'production' ? otp : undefined };
        try {
            sendResult = await sendOtpEmail(normalizedEmail, otp);
        } catch (emailErr) {
            console.error("Email delivery warning:", emailErr.message);
        }

        return res.status(200).json({
            message: "Registration initiated! Please check your email for the verification OTP.",
            email: user.email,
            requiresOtp: true
        });
    } catch (err) {
        return handleAuthControllerError(res, err);
    }
}

/**
 * @name verifyOtpController
 * @description expects {email, otp} req
 * @access public
 */
async function verifyOtpController(req, res) {
    const { email, otp } = req.body;
    try {
        if (!email || !otp) {
            return res.status(400).json({
                message: "Email and OTP code are required"
            });
        }

        const normalizedEmail = email.trim().toLowerCase();
        const trimmedOtp = String(otp).trim();

        // Check if OTP verification is temporarily locked out
        const otpLock = await checkOtpLockout(normalizedEmail);
        if (otpLock.isLocked) {
            const minutesLeft = Math.ceil(otpLock.remainingSeconds / 60);
            return res.status(423).json({
                message: `OTP verification is temporarily locked due to too many failed attempts. Please try again in ${minutesLeft} minute${minutesLeft > 1 ? 's' : ''}.`,
                locked: true,
                retryAfterSeconds: otpLock.remainingSeconds
            });
        }

        // Check MongoDB for active OTP
        let isValidOtp = false;
        const validOtpRecord = await otpModel.findOne({ email: normalizedEmail, otp: trimmedOtp });
        if (validOtpRecord) {
            // Ensure OTP is within strict 10-minute (600s) TTL window
            const ageInSeconds = (Date.now() - new Date(validOtpRecord.createdAt).getTime()) / 1000;
            if (ageInSeconds <= 600) {
                isValidOtp = true;
            }
        }

        if (!isValidOtp) {
            const failResult = await recordFailedOtpAttempt(normalizedEmail, req.ip, req);
            if (failResult.isLocked) {
                return res.status(423).json({
                    message: "Account OTP verification has been temporarily locked for 15 minutes due to multiple failed attempts.",
                    locked: true,
                    retryAfterSeconds: failResult.lockoutSeconds
                });
            }
            return res.status(400).json({
                message: "Invalid or expired verification OTP code"
            });
        }

        // Clear failed OTP attempts upon success
        await recordSuccessfulOtp(normalizedEmail);

        const user = await userModel.findOneAndUpdate(
            { email: normalizedEmail },
            { isVerified: true },
            { returnDocument: 'after' }
        );

        if (!user) {
            return res.status(404).json({
                message: "User account not found"
            });
        }

        // Delete used OTP from DB
        await otpModel.deleteMany({ email: normalizedEmail });

        // Generate JWT token & track active session
        const token = await issueUserTokenAndSession(user, req, res);

        // Record immediate authenticated activity
        recordUserActivity(user._id, { force: true }).catch(() => {});

        if (['admin', 'super_admin'].includes(user.role)) {
            try {
                const { recordAdminAudit } = require('../services/auditLog.service');
                recordAdminAudit({
                    req: { ...req, user: { _id: user._id, role: user.role } },
                    action: 'ADMIN_LOGIN',
                    category: 'AUTH',
                    severity: 'INFO',
                    targetId: user._id,
                    targetType: 'AdminAccount',
                    targetIdentifier: `${user.username} (${user.email})`,
                    after: { role: user.role, email: user.email },
                    changeSummary: `Administrator "${user.username}" logged in.`
                });
            } catch (_) {}
        }

        return res.status(200).json({
            message: "Email verified and logged in successfully!",
            user: {
                id: user._id,
                username: user.username,
                email: user.email,
                plan: user.plan || 'free',
                role: user.role || 'user',
                isAdmin: ['admin', 'super_admin'].includes(user.role)
            }
        });
    } catch (err) {
        return handleAuthControllerError(res, err);
    }
}

/**
 * @name resendOtpController
 * @description expects {email} req
 * @access public
 */
async function resendOtpController(req, res) {
    const { email } = req.body;
    try {
        if (!email) {
            return res.status(400).json({ message: "Email is required" });
        }

        const normalizedEmail = email.trim().toLowerCase();
        const user = await userModel.findOne({ email: normalizedEmail });

        if (!user) {
            return res.status(404).json({ message: "User account not found" });
        }

        // Rate limit check: restrict OTP generation to once every 2 minutes
        const activeOtp = await otpModel.findOne({ email: normalizedEmail });
        if (activeOtp) {
            const elapsedSeconds = (Date.now() - new Date(activeOtp.createdAt).getTime()) / 1000;
            const COOLDOWN_PERIOD = 120; // 2 minutes (120 seconds)
            if (elapsedSeconds < COOLDOWN_PERIOD) {
                const remaining = Math.ceil(COOLDOWN_PERIOD - elapsedSeconds);
                return res.status(429).json({
                    message: `Please wait ${remaining} seconds before requesting another verification code.`
                });
            }
        }

        const otp = Math.floor(100000 + Math.random() * 900000).toString();
        await otpModel.deleteMany({ email: normalizedEmail });
        await otpModel.create({ email: normalizedEmail, otp });

        let sendResult = { success: false, fallbackOtp: process.env.NODE_ENV !== 'production' ? otp : undefined };
        try {
            sendResult = await sendOtpEmail(normalizedEmail, otp);
        } catch (emailErr) {
            console.error("Email delivery warning:", emailErr.message);
        }

        return res.status(200).json({
            message: "Verification OTP code resent to your email!",
            email: user.email
        });
    } catch (err) {
        return handleAuthControllerError(res, err);
    }
}

/**
 * @name loginController
 * @description expects {email, password} req
 * @access public 
 */
async function loginController(req, res) {
    const { email, password } = req.body;
    try {
        if (!email || !password) {
            return res.status(400).json({
                message: "Provide all details carefully"
            });
        }

        const normalizedEmail = email.trim().toLowerCase();

        // Check if account is temporarily locked out from brute-force attempts
        const lockoutStatus = await checkAccountLockout(normalizedEmail);
        if (lockoutStatus.isLocked) {
            const minutesLeft = Math.ceil(lockoutStatus.remainingSeconds / 60);
            return res.status(423).json({
                message: `Account is temporarily locked due to consecutive failed login attempts. Please try again in ${minutesLeft} minute${minutesLeft > 1 ? 's' : ''}.`,
                locked: true,
                retryAfterSeconds: lockoutStatus.remainingSeconds
            });
        }

        // Check userModel for user login
        const user = await userModel.findOne({ email: normalizedEmail });

        if (!user || user.isDeleted) {
            const failResult = await recordFailedLoginAttempt(normalizedEmail, req.ip, req);
            if (failResult.isLocked) {
                return res.status(423).json({
                    message: "Account has been temporarily locked for 15 minutes due to multiple failed login attempts.",
                    locked: true,
                    retryAfterSeconds: failResult.lockoutSeconds
                });
            }
            return res.status(400).json({
                message: "Invalid email or password"
            });
        }

        const isPasswordValid = await bcrypt.compare(password, user.password);

        if (!isPasswordValid) {
            const failResult = await recordFailedLoginAttempt(normalizedEmail, req.ip, req);
            if (failResult.isLocked) {
                return res.status(423).json({
                    message: "Account has been temporarily locked for 15 minutes due to multiple failed login attempts.",
                    locked: true,
                    retryAfterSeconds: failResult.lockoutSeconds
                });
            }
            return res.status(400).json({
                message: "Please enter a valid password"
            });
        }

        // Authentication succeeded: clear failed attempt tracker
        await recordSuccessfulLogin(normalizedEmail);

        if (!user.isVerified) {
            // Send a fresh OTP to the unverified user
            const otp = Math.floor(100000 + Math.random() * 900000).toString();
            await otpModel.deleteMany({ email: normalizedEmail });
            await otpModel.create({ email: normalizedEmail, otp });

            let sendResult = { success: false, fallbackOtp: otp };
            try {
                sendResult = await sendOtpEmail(normalizedEmail, otp);
            } catch (emailErr) {
                console.error("Email delivery warning:", emailErr.message);
            }

            const message = "Your email is not verified yet. A new verification OTP code has been sent to your email.";
            const responsePayload = {
                message,
                requiresOtp: true,
                email: user.email
            };

            // In local development or test environments without SMTP, provide fallbackOtp safely
            if (process.env.NODE_ENV !== 'production' && !sendResult?.success && sendResult?.fallbackOtp) {
                responsePayload.fallbackOtp = sendResult.fallbackOtp;
            }

            return res.status(403).json(responsePayload);
        }

        // Generate JWT token & track active session
        const token = await issueUserTokenAndSession(user, req, res);

        // Record immediate authenticated activity
        recordUserActivity(user._id, { force: true }).catch(() => {});

        if (['admin', 'super_admin'].includes(user.role)) {
            try {
                const { recordAdminAudit } = require('../services/auditLog.service');
                recordAdminAudit({
                    req: { ...req, user: { _id: user._id, role: user.role } },
                    action: 'ADMIN_LOGIN',
                    category: 'AUTH',
                    severity: 'INFO',
                    targetId: user._id,
                    targetType: 'AdminAccount',
                    targetIdentifier: `${user.username} (${user.email})`,
                    after: { role: user.role, email: user.email },
                    changeSummary: `Administrator "${user.username}" logged in.`
                });
            } catch (_) {}
        }

        return res.status(200).json({
            message: "User logged in successfully",
            user: {
                id: user._id,
                username: user.username,
                email: user.email,
                plan: user.plan || 'free',
                role: user.role || 'user',
                isAdmin: ['admin', 'super_admin'].includes(user.role)
            }
        });
    } catch (err) {
        return handleAuthControllerError(res, err);
    }
}

/**
 * @name logoutController
 * @description clear token from user cookies and blacklist the token in Redis & DB.
 * @access public
 */
async function logoutController(req, res) {
    const token = req.cookies.token;

    if (!token) {
        return res.status(400).json({
            message: "No token found"
        });
    }

    // Blacklist token in Redis (24hr TTL) & DB
    await blacklistTokenInRedis(token, 86400);
    await blacklistModel.create({ token });

    let decoded = null;
    try {
        decoded = JWT.verify(token, process.env.JWT_SECRET);
    } catch (_) {
        decoded = JWT.decode(token);
    }

    if (decoded?.sid) {
        try {
            await revokeSession(decoded.sid, {
                actorId: decoded.id,
                actorRole: decoded.role,
                isSelfRevoke: true,
                reason: 'User logout',
                req
            });
        } catch (err) {
            console.error('Session revoke error on logout:', err.message);
        }
    }

    try {
        if (decoded?.id) {
            const adminUser = await userModel.findById(decoded.id).select("username email role");
            if (adminUser && ['admin', 'super_admin'].includes(adminUser.role)) {
                const { recordAdminAudit } = require('../services/auditLog.service');
                recordAdminAudit({
                    req: { ...req, user: { _id: adminUser._id, role: adminUser.role } },
                    action: 'ADMIN_LOGOUT',
                    category: 'AUTH',
                    severity: 'INFO',
                    targetId: adminUser._id,
                    targetType: 'AdminAccount',
                    targetIdentifier: `${adminUser.username} (${adminUser.email})`,
                    changeSummary: `Administrator "${adminUser.username}" logged out.`
                });
            }
        }
    } catch (_) {}

    res.clearCookie("token", cookieOptions);

    return res.status(200).json({
        message: "User logged out successfully"
    });
}

/**
 * @name getMeController
 * @description get the current logged in user details
 * @access private
*/
async function getMeController(req, res) {
    const token = req.cookies.token;

    if (!token) {
        return res.status(200).json({
            message: "No active session",
            user: null
        });
    }

    let isBlacklisted = await isTokenBlacklistedInRedis(token);
    if (!isBlacklisted) {
        const isTokenBlacklisted = await blacklistModel.findOne({ token });
        if (isTokenBlacklisted) isBlacklisted = true;
    }

    if (isBlacklisted) {
        res.clearCookie("token", cookieOptions);

        return res.status(200).json({
            message: "Session expired",
            user: null
        });
    }

    try {
        const decoded = JWT.verify(token, process.env.JWT_SECRET);

        // Check if session has been explicitly revoked
        const sessionRevoked = await isSessionRevoked(decoded.sid, decoded.id, decoded.iat);
        if (sessionRevoked) {
            res.clearCookie("token", cookieOptions);
            return res.status(200).json({
                message: "Session revoked",
                user: null
            });
        }
        
        let account = null;
        let isAdmin = false;

        if (decoded.isAdmin || ['admin', 'super_admin'].includes(decoded.role)) {
            account = await adminModel.findById(decoded.id).select("-password");
            if (account) isAdmin = true;
        }

        if (!account) {
            account = await userModel.findById(decoded.id).select("-password");
            if (!account) {
                account = await adminModel.findById(decoded.id).select("-password");
                if (account) isAdmin = true;
            }
        }

        if (!account) {
            res.clearCookie("token", cookieOptions);
            return res.status(200).json({
                message: "User not found",
                user: null
            });
        }

        return res.status(200).json({
            message: "User details fetched successfully",
            user: {
                id: account._id,
                username: account.username,
                email: account.email,
                plan: account.plan || 'free',
                role: account.role || (isAdmin ? 'admin' : 'user'),
                isAdmin: isAdmin || ['admin', 'super_admin'].includes(account.role),
                isBlocked: account.isBlocked || false,
                customBonusCredits: account.customBonusCredits || 0,
                blockedFeatures: account.blockedFeatures || {
                    aiAssistant: false,
                    resumeGeneration: false,
                    coverLetterGeneration: false,
                    interviewReports: false
                },
                careerProfile: account.careerProfile || {
                    selfDescription: "",
                    targetRole: "Full Stack Developer",
                    targetCompanies: ["Product Companies"],
                    experienceLevel: "fresher",
                    savedRoadmaps: []
                }
            }
        });
    } catch (err) {
        res.clearCookie("token", cookieOptions);

        return res.status(200).json({
            message: "Invalid session",
            user: null
        });
    }
}

/**
 * @name forgotPasswordController
 * @description expects {email} req, generates reset OTP & sends to user email
 * @access public
 */
async function forgotPasswordController(req, res) {
    const { email } = req.body;
    try {
        if (!email) {
            return res.status(400).json({ message: "Email is required" });
        }

        const normalizedEmail = email.trim().toLowerCase();
        const user = await userModel.findOne({ email: normalizedEmail });

        if (!user) {
            return res.status(404).json({ message: "User account with this email was not found." });
        }

        // Rate limit check: restrict OTP generation to once every 2 minutes
        const activeOtp = await otpModel.findOne({ email: normalizedEmail });
        if (activeOtp) {
            const elapsedSeconds = (Date.now() - new Date(activeOtp.createdAt).getTime()) / 1000;
            const COOLDOWN_PERIOD = 120;
            if (elapsedSeconds < COOLDOWN_PERIOD) {
                const remaining = Math.ceil(COOLDOWN_PERIOD - elapsedSeconds);
                return res.status(429).json({
                    message: `Please wait ${remaining} seconds before requesting another password reset code.`
                });
            }
        }

        const otp = Math.floor(100000 + Math.random() * 900000).toString();
        await otpModel.deleteMany({ email: normalizedEmail });
        await otpModel.create({ email: normalizedEmail, otp });

        let sendResult = { success: false, fallbackOtp: process.env.NODE_ENV !== 'production' ? otp : undefined };
        try {
            sendResult = await sendOtpEmail(normalizedEmail, otp);
        } catch (emailErr) {
            console.error("Email delivery warning:", emailErr.message);
        }

        return res.status(200).json({
            message: "Password reset OTP sent to your email!",
            email: user.email
        });
    } catch (err) {
        return handleAuthControllerError(res, err);
    }
}

/**
 * @name resetPasswordController
 * @description expects {email, otp, newPassword} req, verifies OTP and updates password
 * @access public
 */
async function resetPasswordController(req, res) {
    const { email, otp, newPassword } = req.body;
    try {
        if (!email || !otp || !newPassword) {
            return res.status(400).json({
                message: "Email, OTP code, and new password are required."
            });
        }

        if (newPassword.length < 6) {
            return res.status(400).json({
                message: "Password must be at least 6 characters long."
            });
        }

        const normalizedEmail = email.trim().toLowerCase();
        const trimmedOtp = String(otp).trim();

        // Check MongoDB for active OTP
        let isValidOtp = false;
        const validOtpRecord = await otpModel.findOne({ email: normalizedEmail, otp: trimmedOtp });
        if (validOtpRecord) {
            const ageInSeconds = (Date.now() - new Date(validOtpRecord.createdAt).getTime()) / 1000;
            if (ageInSeconds <= 600) {
                isValidOtp = true;
            }
        }

        if (!isValidOtp) {
            return res.status(400).json({
                message: "Invalid or expired verification OTP code."
            });
        }

        const user = await userModel.findOne({ email: normalizedEmail });
        if (!user) {
            return res.status(404).json({
                message: "User account not found."
            });
        }

        const hash = await bcrypt.hash(newPassword, 10);
        user.password = hash;
        user.isVerified = true;
        await user.save();

        // Delete used OTP
        await otpModel.deleteMany({ email: normalizedEmail });

        return res.status(200).json({
            message: "Password reset successfully! You can now log in with your new password."
        });
    } catch (err) {
        return handleAuthControllerError(res, err);
    }
}

/**
 * @name getUserUsageController
 * @description Get remaining generation & AI assistant attempt limits for logged in user
 * @access private
 */
async function getUserUsageController(req, res) {
    try {
        const token = req.cookies.token;
        if (!token) {
            return res.status(401).json({ message: "Unauthorized" });
        }

        const decoded = JWT.verify(token, process.env.JWT_SECRET);
        const user = await userModel.findById(decoded.id);
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }

        // Generation credits — now read from MongoDB
        const { getUserGenCredits } = require('../middleware/rateLimiter.middleware');
        const genCredits = await getUserGenCredits(user);
        const userPlan = genCredits.plan;
        const userId = user._id.toString();

        const genBonus = user.customBonusCredits || 0;
        const aiBonus = user.customAiBonusCredits !== undefined ? user.customAiBonusCredits : (genBonus * 3);

        const { PLANS } = require('../constants/plans.constants');
        const aiLimits = {
            free: PLANS?.FREE?.aiCreditsLimit ?? 10,
            pro: PLANS?.PRO?.aiCreditsLimit ?? 50,
            premium: PLANS?.PREMIUM?.aiCreditsLimit ?? 150
        };
        const aiLimit = Math.max(0, (aiLimits[userPlan] ?? aiLimits.free) + aiBonus);

        // AI assistant usage — still from Redis (daily limit, key matches rate limiter)
        let aiUsed = 0;
        try {
            const { getRedisClient } = require('../config/redis');
            const redis = getRedisClient();
            if (redis && (redis.status === 'ready' || redis.status === 'connect')) {
                // Fixed key: must match the key format used by createTieredRateLimiter
                // Rate limiter writes to: ratelimit:ai-assistant:user:{userId}
                const aiKey = `ratelimit:ai-assistant:user:${userId}`;
                const aiVal = await redis.get(aiKey);
                aiUsed = parseInt(aiVal || '0', 10);
            }
        } catch (redisErr) {
            console.error("Redis usage lookup warning:", redisErr.message);
        }

        return res.status(200).json({
            userPlan,
            customBonusCredits: genBonus,
            customAiBonusCredits: aiBonus,
            blockedFeatures: user.blockedFeatures || {
                aiAssistant: false,
                resumeGeneration: false,
                coverLetterGeneration: false,
                interviewReports: false
            },
            fullGenerations: {
                limit: genCredits.limit,
                used: genCredits.used,
                remaining: genCredits.remaining
            },
            aiAssistant: {
                limit: aiLimit,
                used: aiUsed,
                remaining: Math.max(0, aiLimit - aiUsed)
            }
        });
    } catch (err) {
        return handleAuthControllerError(res, err);
    }
}

/**
 * @name googleSupabaseAuthController
 * @description Authenticate user via Supabase Google OAuth token
 * @access public
 */
async function googleSupabaseAuthController(req, res) {
    const { accessToken } = req.body;
    try {
        if (!accessToken) {
            return res.status(400).json({
                message: "Supabase access token is required."
            });
        }

        const client = getSupabaseClient() || supabase;
        if (!client) {
            console.error("[SUPABASE AUTH] Supabase client unavailable on server. Checked variables: SUPABASE_URL, SUPABASE_SECRET_KEY, SUPABASE_PUBLISHABLE_KEY, SUPABASE_ANON_KEY");
            return res.status(500).json({
                message: "Supabase is not configured on the server."
            });
        }

        // Verify token directly with Supabase Auth
        const { data: { user: sbUser }, error: sbError } = await client.auth.getUser(accessToken);

        if (sbError || !sbUser || !sbUser.email) {
            return res.status(401).json({
                message: "Invalid or expired Google authentication session. Please try again."
            });
        }

        const normalizedEmail = sbUser.email.trim().toLowerCase();

        // Check if user already exists
        let user = await userModel.findOne({ email: normalizedEmail });

        if (user) {
            // If user is suspended/blocked
            if (user.isBlocked) {
                return res.status(403).json({
                    message: "Your account has been suspended by an administrator. Please contact support."
                });
            }

            // If user exists but was unverified, mark verified because Google verified their email
            if (!user.isVerified) {
                user.isVerified = true;
                await user.save();
            }
        } else {
            // Check if new user registrations are globally disabled
            const appSettings = await appSettingsService.getAppSettings();
            if (appSettings?.newRegistrationEnabled === false) {
                return res.status(403).json({
                    success: false,
                    message: "New user registrations are currently disabled by system administrators."
                });
            }

            // New user registration via Google OAuth
            // Generate a clean, unique username
            const rawName = (sbUser.user_metadata?.full_name || sbUser.user_metadata?.name || normalizedEmail.split('@')[0])
                .replace(/[^a-zA-Z0-9_]/g, '')
                .slice(0, 20) || 'user';
            
            let uniqueUsername = rawName;
            let counter = 1;
            while (await userModel.findOne({ username: uniqueUsername })) {
                const randomSuffix = Math.floor(100 + Math.random() * 900);
                uniqueUsername = `${rawName}_${randomSuffix}`.slice(0, 25);
                counter++;
                if (counter > 10) {
                    uniqueUsername = `user_${Date.now().toString().slice(-6)}`;
                    break;
                }
            }

            // Secure random password hash
            const randomPassword = crypto.randomBytes(32).toString('hex');
            const hashedPassword = await bcrypt.hash(randomPassword, 10);

            user = await userModel.create({
                username: uniqueUsername,
                email: normalizedEmail,
                password: hashedPassword,
                isVerified: true,
                plan: 'free',
                role: 'user'
            });
        }

        // Generate application JWT & track active session
        const token = await issueUserTokenAndSession(user, req, res);

        // Record immediate authenticated activity
        recordUserActivity(user._id, { force: true }).catch(() => {});

        if (['admin', 'super_admin'].includes(user.role)) {
            try {
                const { recordAdminAudit } = require('../services/auditLog.service');
                recordAdminAudit({
                    req: { ...req, user: { _id: user._id, role: user.role } },
                    action: 'ADMIN_LOGIN',
                    category: 'AUTH',
                    severity: 'INFO',
                    targetId: user._id,
                    targetType: 'AdminAccount',
                    targetIdentifier: `${user.username} (${user.email})`,
                    after: { role: user.role, email: user.email },
                    changeSummary: `Administrator "${user.username}" logged in.`
                });
            } catch (_) {}
        }

        return res.status(200).json({
            message: "Authenticated successfully with Google",
            user: {
                id: user._id,
                username: user.username,
                email: user.email,
                plan: user.plan || 'free',
                role: user.role || 'user',
                isAdmin: ['admin', 'super_admin'].includes(user.role),
                careerProfile: user.careerProfile || {
                    selfDescription: "",
                    targetRole: "Full Stack Developer",
                    targetCompanies: ["Product Companies"],
                    experienceLevel: "fresher",
                    savedRoadmaps: []
                }
            }
        });
    } catch (err) {
        return handleAuthControllerError(res, err);
    }
}

/**
 * @name updateCareerProfileController
 * @description update user selfDescription, targetRole, targetCompanies, or save a roadmap
 * @access private (authUser)
 */
async function updateCareerProfileController(req, res) {
    try {
        const userId = req.user.id;
        const {
            selfDescription,
            targetRole,
            targetCompanies,
            experienceLevel,
            newRoadmap,
            newDescription,
            deleteDescriptionId,
            deleteDescriptionTitle
        } = req.body;

        const updateFields = {};
        if (selfDescription !== undefined) updateFields["careerProfile.selfDescription"] = selfDescription.trim();
        if (targetRole !== undefined) updateFields["careerProfile.targetRole"] = targetRole.trim();
        if (Array.isArray(targetCompanies)) updateFields["careerProfile.targetCompanies"] = targetCompanies;
        if (experienceLevel !== undefined) updateFields["careerProfile.experienceLevel"] = experienceLevel;

        const updateQuery = {};
        if (Object.keys(updateFields).length > 0) {
            updateQuery.$set = updateFields;
        }

        // Push new saved roadmap
        if (newRoadmap?.title && newRoadmap?.url) {
            updateQuery.$push = updateQuery.$push || {};
            updateQuery.$push["careerProfile.savedRoadmaps"] = {
                title: newRoadmap.title,
                url: newRoadmap.url,
                topic: newRoadmap.topic || "General",
                savedAt: new Date()
            };
        }

        // Push new saved self-description preset
        if (newDescription?.title && newDescription?.content) {
            updateQuery.$push = updateQuery.$push || {};
            updateQuery.$push["careerProfile.savedDescriptions"] = {
                title: newDescription.title.trim(),
                content: newDescription.content.trim(),
                isDefault: Boolean(newDescription.isDefault)
            };
        }

        // Pull / Delete a saved self-description preset
        if (deleteDescriptionId || deleteDescriptionTitle) {
            updateQuery.$pull = updateQuery.$pull || {};
            if (deleteDescriptionId) {
                updateQuery.$pull["careerProfile.savedDescriptions"] = { _id: deleteDescriptionId };
            } else if (deleteDescriptionTitle) {
                updateQuery.$pull["careerProfile.savedDescriptions"] = { title: deleteDescriptionTitle };
            }
        }

        const updatedUser = await userModel.findByIdAndUpdate(
            userId,
            updateQuery,
            { new: true, select: "careerProfile username email plan" }
        );

        if (!updatedUser) {
            return res.status(404).json({ message: "User not found" });
        }

        return res.status(200).json({
            message: "Career profile updated successfully",
            careerProfile: updatedUser.careerProfile
        });
    } catch (err) {
        return handleAuthControllerError(res, err);
    }
}

/**
 * @name updateProfileController
 * @description update user profile basic info (username)
 * @access private (authUser)
 */
async function updateProfileController(req, res) {
    try {
        const userId = req.user.id;
        const { username } = req.body;

        if (!username || !username.trim()) {
            return res.status(400).json({ message: "Username cannot be empty." });
        }

        const cleanUsername = username.trim();

        if (cleanUsername.length < 2 || cleanUsername.length > 30) {
            return res.status(400).json({ message: "Username must be between 2 and 30 characters." });
        }

        // Check if username is already taken by another user
        const existingUser = await userModel.findOne({ 
            username: cleanUsername, 
            _id: { $ne: userId } 
        });
        if (existingUser) {
            return res.status(400).json({ message: "Username is already taken by another account." });
        }

        let updatedUser = await userModel.findByIdAndUpdate(
            userId,
            { $set: { username: cleanUsername } },
            { new: true, select: "-password" }
        );

        let isAdmin = false;
        if (!updatedUser) {
            updatedUser = await adminModel.findByIdAndUpdate(
                userId,
                { $set: { username: cleanUsername } },
                { new: true, select: "-password" }
            );
            if (updatedUser) isAdmin = true;
        }

        if (!updatedUser) {
            return res.status(404).json({ message: "User not found." });
        }

        // Refresh JWT cookie with updated username
        const token = JWT.sign(
            {
                id: updatedUser._id,
                username: updatedUser.username,
                plan: updatedUser.plan || 'free',
                role: updatedUser.role || (isAdmin ? 'admin' : 'user'),
                isAdmin: isAdmin || ['admin', 'super_admin'].includes(updatedUser.role),
                ...(req.sessionId ? { sid: req.sessionId } : {})
            },
            process.env.JWT_SECRET,
            { expiresIn: "1d" }
        );
        res.cookie("token", token, cookieOptions);

        // Record immediate authenticated activity on profile update
        recordUserActivity(updatedUser._id, { force: true }).catch(() => {});

        return res.status(200).json({
            message: "Profile updated successfully.",
            user: {
                id: updatedUser._id,
                username: updatedUser.username,
                email: updatedUser.email,
                plan: updatedUser.plan || 'free',
                role: updatedUser.role || (isAdmin ? 'admin' : 'user'),
                isAdmin: isAdmin || ['admin', 'super_admin'].includes(updatedUser.role),
                careerProfile: updatedUser.careerProfile
            }
        });
    } catch (err) {
        return handleAuthControllerError(res, err);
    }
}

module.exports = {
    registerUserController,
    verifyOtpController,
    resendOtpController,
    loginController,
    logoutController,
    getMeController,
    forgotPasswordController,
    resetPasswordController,
    getUserUsageController,
    googleSupabaseAuthController,
    updateCareerProfileController,
    updateProfileController
};
