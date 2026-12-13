const crypto = require('crypto');
const sharp = require('sharp');
const { getSupabaseClient } = require('../config/supabase.config');

const RESUME_PHOTOS_BUCKET = process.env.SUPABASE_RESUME_BUCKET || 'resume-photos';
let bucketEnsured = false;

/**
 * Compress a user-uploaded profile photo by ~80-95% using Sharp while preserving
 * crisp facial clarity for A4 resume rendering and PDF export.
 *
 * Strips EXIF/GPS metadata, auto-rotates based on orientation tag, resizes into a
 * compact portrait/avatar envelope, and encodes to WebP.
 */
async function compressProfilePhoto(inputBuffer) {
    if (!Buffer.isBuffer(inputBuffer) || inputBuffer.length === 0) {
        throw new Error('Image buffer is empty or invalid.');
    }

    const originalBytes = inputBuffer.length;

    const encodePass = async (maxDim, quality) => {
        const { data, info } = await sharp(inputBuffer, { failOnError: false })
            .rotate() // auto-orient and strip EXIF/metadata
            .resize(maxDim, maxDim, {
                fit: 'inside',
                withoutEnlargement: true,
            })
            .webp({
                quality,
                alphaQuality: Math.max(55, quality - 10),
                effort: 6,
                smartSubsample: true,
            })
            .toBuffer({ resolveWithObject: true });

        return {
            buffer: data,
            width: info.width,
            height: info.height,
        };
    };

    // Pass 1: sharp standard crisp profile avatar (max 420px, quality 70)
    let best = await encodePass(420, 70);

    // Pass 2: if source is >= 15 KB and savings < 80%, step down slightly to hit 80-90%+ compression
    if (originalBytes >= 15 * 1024 && best.buffer.length / originalBytes > 0.2) {
        const secondPass = await encodePass(320, 52);
        if (secondPass.buffer.length < best.buffer.length) {
            best = secondPass;
        }
    }

    // Pass 3: aggressive fallback for dense/noisy large images that still exceed 20% of source
    if (originalBytes >= 40 * 1024 && best.buffer.length / originalBytes > 0.2) {
        const thirdPass = await encodePass(260, 42);
        if (thirdPass.buffer.length < best.buffer.length) {
            best = thirdPass;
        }
    }

    const compressedBytes = best.buffer.length;
    const savedPercent = originalBytes > 0
        ? Math.max(0, Math.round(((originalBytes - compressedBytes) / originalBytes) * 1000) / 10)
        : 0;

    return {
        buffer: best.buffer,
        contentType: 'image/webp',
        ext: 'webp',
        width: best.width,
        height: best.height,
        originalBytes,
        compressedBytes,
        savedPercent,
    };
}

/**
 * Ensures the Supabase Storage bucket exists and is public for resume photo URLs.
 */
async function ensureResumePhotosBucket(supabase) {
    if (bucketEnsured) return;

    try {
        const { error: getErr } = await supabase.storage.getBucket(RESUME_PHOTOS_BUCKET);
        if (!getErr) {
            bucketEnsured = true;
            return;
        }

        const { error: createErr } = await supabase.storage.createBucket(RESUME_PHOTOS_BUCKET, {
            public: true,
            fileSizeLimit: 2 * 1024 * 1024, // 2MB per compressed file
            allowedMimeTypes: ['image/webp', 'image/jpeg', 'image/png'],
        });

        if (!createErr || /already exists/i.test(createErr.message || '')) {
            bucketEnsured = true;
        }
    } catch (err) {
        // Non-fatal here: if anon key cannot call getBucket/createBucket, upload call below will verify access
        console.warn('[ImageStorage] Bucket pre-check note:', err.message);
    }
}

/**
 * Uploads compressed image buffer to Supabase Storage and returns its public HTTPS URL + storage path.
 */
async function uploadResumeImageToSupabase({ buffer, contentType, ext = 'webp', userId, interviewReportId }) {
    const supabase = getSupabaseClient();
    if (!supabase) {
        throw new Error('Supabase Storage is not configured on the server (missing SUPABASE_URL or key).');
    }

    await ensureResumePhotosBucket(supabase);

    const safeUser = String(userId || 'anonymous').replace(/[^a-zA-Z0-9_-]/g, '');
    const safeReport = String(interviewReportId || 'draft').replace(/[^a-zA-Z0-9_-]/g, '');
    const uniqueSuffix = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const storagePath = `resumes/${safeUser}/${safeReport}/${uniqueSuffix}.${ext}`;

    const { error: uploadError } = await supabase.storage
        .from(RESUME_PHOTOS_BUCKET)
        .upload(storagePath, buffer, {
            contentType,
            cacheControl: '31536000',
            upsert: false,
        });

    if (uploadError) {
        throw new Error(`Supabase Storage upload failed: ${uploadError.message}`);
    }

    const { data: publicData } = supabase.storage
        .from(RESUME_PHOTOS_BUCKET)
        .getPublicUrl(storagePath);

    if (!publicData?.publicUrl) {
        throw new Error('Supabase Storage did not return a public URL for uploaded photo.');
    }

    return {
        publicUrl: publicData.publicUrl,
        storagePath,
        bucket: RESUME_PHOTOS_BUCKET,
    };
}

/**
 * Deletes a previously stored resume image from Supabase Storage (non-throwing cleanup).
 */
async function deleteResumeImageFromSupabase(storagePath) {
    if (!storagePath || typeof storagePath !== 'string') return false;
    try {
        const supabase = getSupabaseClient();
        if (!supabase) return false;

        const { error } = await supabase.storage
            .from(RESUME_PHOTOS_BUCKET)
            .remove([storagePath]);

        if (error) {
            console.warn('[ImageStorage] Failed to remove old photo:', error.message);
            return false;
        }
        return true;
    } catch (err) {
        console.warn('[ImageStorage] Exception removing old photo:', err.message);
        return false;
    }
}

module.exports = {
    RESUME_PHOTOS_BUCKET,
    compressProfilePhoto,
    uploadResumeImageToSupabase,
    deleteResumeImageFromSupabase,
};
