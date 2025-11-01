import { Router } from 'express';
import { chatController } from '../controllers/chat';
import { authenticate } from '../middleware/auth';
import { requireAdminMFA } from '../middleware/adminAuth';
import rateLimit from 'express-rate-limit';

const router = Router();

// Rate limiting for chat endpoints
const chatRateLimit = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 60, // 60 requests per minute
  message: {
    success: false,
    message: 'Too many chat requests, please try again later'
  },
  standardHeaders: true,
  legacyHeaders: false
});

const adminChatRateLimit = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 100, // 100 requests per minute for admins
  message: {
    success: false,
    message: 'Too many admin chat requests, please try again later'
  },
  standardHeaders: true,
  legacyHeaders: false
});

// Apply rate limiting to all chat routes
router.use(chatRateLimit);

// Public/User routes (require authentication but not admin)
router.get('/history/:sessionId', authenticate, chatController.getChatHistory);
router.post('/mark-read', authenticate, chatController.markAsRead);
router.get('/unread-count/:sessionId', authenticate, chatController.getUnreadCount);

// Admin-only routes
router.use(adminChatRateLimit); // Higher rate limit for admin routes
router.get('/sessions', authenticate, /*requireAdminMFA,*/ chatController.getActiveSessions);
router.post('/assign-session', authenticate, requireAdminMFA, chatController.assignSession);
router.post('/close-session', authenticate, requireAdminMFA, chatController.closeSession);
router.get('/statistics', authenticate, requireAdminMFA, chatController.getStatistics);
router.get('/search', authenticate, requireAdminMFA, chatController.searchMessages);
router.post('/cleanup', authenticate, requireAdminMFA, chatController.cleanupSessions);

export default router;