const { streamAssistantChat, processAssistantChat } = require('../ai-assistant');

/**
 * Controller for KIVI AI Assistant Chat
 * Supports Real-Time SSE Token Streaming (sub-200ms initial response)
 * Endpoint: POST /api/assistant/chat
 */
async function chatAssistantController(req, res, next) {
    try {
        const userId = req.user?._id || req.user?.id;
        const userPlan = req.user?.plan || 'free';
        const { reportId, message, selectedText, action, instruction, stream = true, activeTab = '', currentRoute = '', currentResumeHtml = '' } = req.body;

        if (!message && !selectedText && !instruction) {
            return res.status(400).json({ message: 'A prompt message, instruction, or highlighted snippet is required.' });
        }

        // Bounded input sanitation against DoS, payload bombing, and memory exhaustion
        const safeMessage = typeof message === 'string' ? message.slice(0, 15000) : '';
        const safeSelectedText = typeof selectedText === 'string' ? selectedText.slice(0, 15000) : '';
        const safeInstruction = typeof instruction === 'string' ? instruction.slice(0, 15000) : '';
        const safeResumeHtml = typeof currentResumeHtml === 'string' ? currentResumeHtml.slice(0, 500000) : '';

        const wantsStreaming = stream !== false;

        if (wantsStreaming) {
            // Set SSE Headers
            res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache, no-transform');
            res.setHeader('Connection', 'keep-alive');
            res.setHeader('X-Accel-Buffering', 'no'); // Disable proxy buffering for Nginx/Cloudflare
            if (typeof res.flushHeaders === 'function') {
                res.flushHeaders();
            }

            // Keep connection alive with initial ping/comment
            res.write(': keepalive\n\n');

            let clientAborted = false;
            req.on('close', () => {
                clientAborted = true;
            });

            try {
                const result = await streamAssistantChat({
                    userId,
                    reportId,
                    message: safeMessage, selectedText: safeSelectedText, action, instruction: safeInstruction, activeTab, currentRoute, userPlan, currentResumeHtml: safeResumeHtml,
                    onStatus: (status) => {
                        if (!clientAborted) {
                            res.write(`data: ${JSON.stringify({ type: 'status', ...status })}\n\n`);
                        }
                    },
                    onToken: (token) => {
                        if (!clientAborted) {
                            res.write(`data: ${JSON.stringify({ type: 'token', token })}\n\n`);
                        }
                    }
                });

                if (!clientAborted) {
                    res.write(`data: ${JSON.stringify({
                        type: 'done',
                        reply: result.messageForUser || result.reply,
                        messageForUser: result.messageForUser || result.reply,
                        ResumeUpdations: result.ResumeUpdations !== undefined ? result.ResumeUpdations : (result.suggestedSnippet || false),
                        targetText: result.targetText || null,
                        targetSection: result.targetSection || null,
                        suggestedSnippet: result.suggestedSnippet || (result.ResumeUpdations !== false ? result.ResumeUpdations : null),
                        resources: result.resources,
                        profile: result.candidateProfile
                    })}\n\n`);
                    res.write('data: [DONE]\n\n');
                    res.end();
                }
            } catch (streamErr) {
                console.error('[Assistant Controller] Streaming error:', streamErr.message);
                if (!clientAborted) {
                    res.write(`data: ${JSON.stringify({
                        type: 'error',
                        message: streamErr.message || 'Error occurred during AI streaming.'
                    })}\n\n`);
                    res.end();
                }
            }
        } else {
            // Standard JSON response
            const result = await processAssistantChat({
                userId,
                reportId,
                message,
                selectedText,
                action,
                instruction,
                activeTab,
                currentRoute,
                userPlan,
                currentResumeHtml
            });

            return res.status(200).json(result);
        }
    } catch (err) {
        console.error('[Assistant Controller] Chat error:', err);
        return res.status(500).json({ message: err.message || 'Internal AI assistant error' });
    }
}

/**
 * Endpoint: GET /api/assistant/history
 */
async function getAssistantHistoryController(req, res) {
    try {
        const { getCache } = require('../services/redis.service');
        const userId = req.user?._id || req.user?.id;
        const cacheKey = `chat:session:${userId}`;
        const history = (await getCache(cacheKey)) || [];
        return res.status(200).json({ history });
    } catch (err) {
        return res.status(500).json({ message: 'Failed to retrieve assistant history' });
    }
}

/**
 * Endpoint: DELETE /api/assistant/history
 */
async function clearAssistantHistoryController(req, res) {
    try {
        const { deleteCache } = require('../services/redis.service');
        const userId = req.user?._id || req.user?.id;
        const cacheKey = `chat:session:${userId}`;
        await deleteCache(cacheKey);
        return res.status(200).json({ message: 'Assistant chat history cleared' });
    } catch (err) {
        return res.status(500).json({ message: 'Failed to clear assistant history' });
    }
}

module.exports = {
    chatAssistantController,
    getAssistantHistoryController,
    clearAssistantHistoryController
};
