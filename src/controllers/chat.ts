import { Request, Response } from 'express';
import { ChatService } from '../services/chat/chatService';
import { logger } from '../utils/logger';

interface AuthenticatedRequest extends Request {
  userId?: string;
  user?: any;
  isAdmin?: boolean;
  isSuperAdmin?: boolean;
}

export class ChatController {
  private chatService: ChatService;

  constructor() {
    this.chatService = new ChatService();
  }

  /**
   * Get chat history for a specific session
   * GET /api/v1/chat/history/:sessionId
   */
  getChatHistory = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const { sessionId } = req.params;
      const { limit, offset, includeRead } = req.query;

      if (!sessionId) {
        res.status(400).json({
          success: false,
          message: 'Session ID is required'
        });
        return;
      }

      // Check if user has access to this session
      if (!req.isAdmin && !req.isSuperAdmin) {
        // For regular users, they can only access their own session
        // This would need additional validation based on session ownership
        logger.warn(`Non-admin user ${req.userId} attempted to access chat history for session ${sessionId}`);
      }

      const options = {
        limit: limit ? parseInt(limit as string) : 50,
        offset: offset ? parseInt(offset as string) : 0,
        includeRead: includeRead !== 'false'
      };

      const messages = await this.chatService.getChatHistory(sessionId, options);

      res.status(200).json({
        success: true,
        data: {
          sessionId,
          messages,
          count: messages.length
        }
      });

      logger.info(`Chat history retrieved for session: ${sessionId} by user: ${req.userId}`);
    } catch (error) {
      logger.error('Error getting chat history:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to retrieve chat history'
      });
    }
  };

  /**
   * Get all active chat sessions (Admin only)
   * GET /api/v1/chat/sessions
   */
  getActiveSessions = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      // Check admin permissions
      if (!req.isAdmin && !req.isSuperAdmin) {
        res.status(403).json({
          success: false,
          message: 'Admin access required'
        });
        return;
      }

      const { adminId, includeInactive, limit } = req.query;

      const options = {
        adminId: adminId as string,
        includeInactive: includeInactive === 'true',
        limit: limit ? parseInt(limit as string) : 100
      };

      const sessions = await this.chatService.getActiveSessions(options);

      res.status(200).json({
        success: true,
        data: {
          sessions,
          count: sessions.length
        }
      });

      logger.info(`Active sessions retrieved by admin: ${req.userId}`);
    } catch (error) {
      logger.error('Error getting active sessions:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to retrieve active sessions'
      });
    }
  };

  /**
   * Mark messages as read
   * POST /api/v1/chat/mark-read
   */
  markAsRead = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const { sessionId, senderType } = req.body;

      if (!sessionId) {
        res.status(400).json({
          success: false,
          message: 'Session ID is required'
        });
        return;
      }

      if (!req.userId) {
        res.status(401).json({
          success: false,
          message: 'Authentication required'
        });
        return;
      }

      await this.chatService.markMessagesAsRead(sessionId, req.userId, senderType);

      res.status(200).json({
        success: true,
        message: 'Messages marked as read'
      });

      logger.info(`Messages marked as read for session: ${sessionId} by user: ${req.userId}`);
    } catch (error) {
      logger.error('Error marking messages as read:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to mark messages as read'
      });
    }
  };

  /**
   * Get unread message count for a session
   * GET /api/v1/chat/unread-count/:sessionId
   */
  getUnreadCount = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const { sessionId } = req.params;

      if (!sessionId) {
        res.status(400).json({
          success: false,
          message: 'Session ID is required'
        });
        return;
      }

      if (!req.userId) {
        res.status(401).json({
          success: false,
          message: 'Authentication required'
        });
        return;
      }

      const forAdmin = req.isAdmin || req.isSuperAdmin;
      const unreadCount = await this.chatService.getUnreadMessageCount(sessionId, req.userId, forAdmin);

      res.status(200).json({
        success: true,
        data: {
          sessionId,
          unreadCount
        }
      });
    } catch (error) {
      logger.error('Error getting unread count:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to get unread count'
      });
    }
  };

  /**
   * Assign session to admin (Admin only)
   * POST /api/v1/chat/assign-session
   */
  assignSession = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      // Check admin permissions
      if (!req.isAdmin && !req.isSuperAdmin) {
        res.status(403).json({
          success: false,
          message: 'Admin access required'
        });
        return;
      }

      const { sessionId, adminId } = req.body;

      if (!sessionId || !adminId) {
        res.status(400).json({
          success: false,
          message: 'Session ID and Admin ID are required'
        });
        return;
      }

      const session = await this.chatService.assignSessionToAdmin(sessionId, adminId);

      res.status(200).json({
        success: true,
        data: session,
        message: 'Session assigned successfully'
      });

      logger.info(`Session ${sessionId} assigned to admin ${adminId} by ${req.userId}`);
    } catch (error) {
      logger.error('Error assigning session:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to assign session'
      });
    }
  };

  /**
   * Close a chat session (Admin only)
   * POST /api/v1/chat/close-session
   */
  closeSession = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      // Check admin permissions
      if (!req.isAdmin && !req.isSuperAdmin) {
        res.status(403).json({
          success: false,
          message: 'Admin access required'
        });
        return;
      }

      const { sessionId } = req.body;

      if (!sessionId) {
        res.status(400).json({
          success: false,
          message: 'Session ID is required'
        });
        return;
      }

      const session = await this.chatService.closeSession(sessionId);

      res.status(200).json({
        success: true,
        data: session,
        message: 'Session closed successfully'
      });

      logger.info(`Session ${sessionId} closed by admin ${req.userId}`);
    } catch (error) {
      logger.error('Error closing session:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to close session'
      });
    }
  };

  /**
   * Get chat statistics (Admin only)
   * GET /api/v1/chat/statistics
   */
  getStatistics = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      // Check admin permissions
      if (!req.isAdmin && !req.isSuperAdmin) {
        res.status(403).json({
          success: false,
          message: 'Admin access required'
        });
        return;
      }

      const statistics = await this.chatService.getSessionStatistics();

      res.status(200).json({
        success: true,
        data: statistics
      });

      logger.info(`Chat statistics retrieved by admin: ${req.userId}`);
    } catch (error) {
      logger.error('Error getting chat statistics:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to retrieve chat statistics'
      });
    }
  };

  /**
   * Search messages (Admin only)
   * GET /api/v1/chat/search
   */
  searchMessages = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      // Check admin permissions
      if (!req.isAdmin && !req.isSuperAdmin) {
        res.status(403).json({
          success: false,
          message: 'Admin access required'
        });
        return;
      }

      const { query, limit } = req.query;

      if (!query || typeof query !== 'string') {
        res.status(400).json({
          success: false,
          message: 'Search query is required'
        });
        return;
      }

      const searchLimit = limit ? parseInt(limit as string) : 50;
      const messages = await this.chatService.searchMessages(query, req.userId, searchLimit);

      res.status(200).json({
        success: true,
        data: {
          query,
          messages,
          count: messages.length
        }
      });

      logger.info(`Message search performed by admin: ${req.userId}, query: ${query}`);
    } catch (error) {
      logger.error('Error searching messages:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to search messages'
      });
    }
  };

  /**
   * Cleanup expired sessions (Admin only)
   * POST /api/v1/chat/cleanup
   */
  cleanupSessions = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      // Check admin permissions
      if (!req.isAdmin && !req.isSuperAdmin) {
        res.status(403).json({
          success: false,
          message: 'Admin access required'
        });
        return;
      }

      const { timeoutMinutes } = req.body;
      const timeout = timeoutMinutes || 30;

      const cleanedCount = await this.chatService.cleanupExpiredSessions(timeout);

      res.status(200).json({
        success: true,
        data: {
          cleanedSessions: cleanedCount,
          timeoutMinutes: timeout
        },
        message: `Cleaned up ${cleanedCount} expired sessions`
      });

      logger.info(`Session cleanup performed by admin: ${req.userId}, cleaned: ${cleanedCount}`);
    } catch (error) {
      logger.error('Error cleaning up sessions:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to cleanup sessions'
      });
    }
  };
}

// Export controller instance
export const chatController = new ChatController();