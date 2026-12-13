const multer = require('multer')

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 3 * 1024 * 1024 // MaxSize = 3MB
    },
    fileFilter: (req, file, cb) => {
        if (file.mimetype !== 'application/pdf') {
            return cb(new Error('Only PDF files are allowed.'));
        }

        cb(null, true)
    }
})

const ALLOWED_IMAGE_MIME_TYPES = new Set([
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'image/avif',
    'image/gif'
]);

const uploadImage = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 10 * 1024 * 1024 // Allow up to 10MB raw photos before sharp 80-90% compression
    },
    fileFilter: (req, file, cb) => {
        if (!ALLOWED_IMAGE_MIME_TYPES.has((file.mimetype || '').toLowerCase())) {
            return cb(new Error('Only JPG, PNG, WebP, GIF, or AVIF image files are allowed.'));
        }

        cb(null, true)
    }
})

module.exports = upload
module.exports.uploadImage = uploadImage
