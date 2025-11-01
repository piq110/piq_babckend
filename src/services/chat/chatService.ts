import { ChatMessage, IChatMessage } from '../../models/ChatMessage';
import { ChatSession, IChatSession } from '../../models/ChatSession';
import { logger } from '../../utils/logger';

export interface CreateChatMessageDto {
  sessionId: string;
  senderId?: string;
  senderType: 'user' | 'admin';
  message: string;
  timestamp: Date;
  isRead: boolean;
}

export interface ChatHistoryOptions {
  limit?: number;
  offset?: number;
  includeRead?: boolean;
}

export interface ActiveSessionsOptions {
  adminId?: string;
  includeInactive?: boolean;
  limit?: number;
}

export interface SessionInfo {
  ipAddress: string;
  userAgent: string;
  location?: string;
}

export class ChatService {
  /**
   * Save a new chat message to the database
   */
  async saveMessage(messageData: CreateChatMessageDto): Promise<IChatMessage> {
    try {
      // Ensure session exists
      await this.ensureSessionExists(messageData.sessionId, messageData.senderId);

      // Create and save the message
      const message = new ChatMessage({
        sessionId: messageData.sessionId,
        senderId: messageData.senderId,
        senderType: messageData.senderType,
        message: messageData.message,
        timestamp: messageData.timestamp,
        isRead: messageData.isRead,
        readBy: []
      });

      const savedMessage = await message.save();

      // Update session activity
      await this.updateSessionActivity(messageData.sessionId);

      logger.info(`Chat message saved: ${savedMessage._id} for session: ${messageData.sessionId}`);
      return savedMessage;
    } catch (error) {
      logger.error('Error saving chat message:', error);
      throw new Error('Failed to save chat message');
    }
  }

  /**
   * Get chat history for a specific session
   */
  async getChatHistory(sessionId: string, options: ChatHistoryOptions = {}): Promise<IChatMessage[]> {
    try {
      const { limit = 50, offset = 0, includeRead = true } = options;

      const query: any = { sessionId };
      if (!includeRead) {
        query.isRead = false;
      }

      const messages = await ChatMessage.find(query)
        .sort({ timestamp: -1 })
        .skip(offset)
        .limit(limit)
        .populate('senderId', 'firstName lastName email role')
        .exec();

      // Reverse to get chronological order (oldest first)
      return messages.reverse();
    } catch (error) {
      logger.error('Error getting chat history:', error);
      throw new Error('Failed to retrieve chat history');
    }
  }

  /**
   * Get all active chat sessions
   */
  async getActiveSessions(options: ActiveSessionsOptions = {}): Promise<IChatSession[]> {
    try {
      const { adminId, includeInactive = false, limit = 100 } = options;

      const query: any = {};
      if (!includeInactive) {
        query.isActive = true;
      }
      if (adminId) {
        query.assignedAdminId = adminId;
      }

      const sessions = await ChatSession.find(query)
        .sort({ lastActivity: -1 })
        .limit(limit)
        .populate('userId', 'firstName lastName email')
        .populate('assignedAdminId', 'firstName lastName email')
        .exec();

      // Add message count and unread count for each session
      const sessionsWithCounts = await Promise.all(
        sessions.map(async (session) => {
          const [messageCount, unreadCount] = await Promise.all([
            ChatMessage.countDocuments({ sessionId: session.sessionId }),
            ChatMessage.countDocuments({ 
              sessionId: session.sessionId, 
              isRead: false,
              senderType: 'user' // Only count unread user messages for admin view
            })
          ]);

          return {
            ...session.toJSON(),
            messageCount,
            unreadCount
          };
        })
      );

      return sessionsWithCounts as any;
    } catch (error) {
      logger.error('Error getting active sessions:', error);
      throw new Error('Failed to retrieve active sessions');
    }
  }

  /**
   * Mark messages as read by a specific user
   */
  async markMessagesAsRead(sessionId: string, userId: string, senderType?: 'user' | 'admin'): Promise<void> {
    try {
      const query: any = { 
        sessionId,
        readBy: { $ne: userId },
        isRead: false
      };

      // If marking as read by admin, only mark user messages
      // If marking as read by user, only mark admin messages
      if (senderType) {
        query.senderType = senderType === 'admin' ? 'user' : 'admin';
      }

      await ChatMessage.updateMany(
        query,
        { 
          $push: { readBy: userId },
          $set: { isRead: true }
        }
      );

      logger.info(`Messages marked as read for session: ${sessionId} by user: ${userId}`);
    } catch (error) {
      logger.error('Error marking messages as read:', error);
      throw new Error('Failed to mark messages as read');
    }
  }

  /**
   * Get unread message count for a session
   */
  async getUnreadMessageCount(sessionId: string, userId: string, forAdmin: boolean = false): Promise<number> {
    try {
      const query: any = {
        sessionId,
        readBy: { $ne: userId },
        isRead: false
      };

      // For admin view, count unread user messages
      // For user view, count unread admin messages
      if (forAdmin) {
        query.senderType = 'user';
      } else {
        query.senderType = 'admin';
      }

      return await ChatMessage.countDocuments(query);
    } catch (error) {
      logger.error('Error getting unread message count:', error);
      return 0;
    }
  }

  /**
   * Create or update a chat session
   */
  async createOrUpdateSession(
    sessionId: string, 
    sessionInfo: SessionInfo, 
    userId?: string
  ): Promise<IChatSession> {
    try {
      const session = await (ChatSession as any).findOrCreateSession(
        sessionId,
        sessionInfo,
        userId
      );

      logger.info(`Chat session created/updated: ${sessionId}`);
      return session;
    } catch (error) {
      logger.error('Error creating/updating chat session:', error);
      throw new Error('Failed to create or update chat session');
    }
  }

  /**
   * Assign a session to an admin
   */
  async assignSessionToAdmin(sessionId: string, adminId: string): Promise<IChatSession> {
    try {
      const session = await ChatSession.findOne({ sessionId });
      if (!session) {
        throw new Error('Session not found');
      }

      await session.assignToAdmin(adminId);
      logger.info(`Session ${sessionId} assigned to admin: ${adminId}`);
      return session;
    } catch (error) {
      logger.error('Error assigning session to admin:', error);
      throw new Error('Failed to assign session to admin');
    }
  }

  /**
   * Close a chat session
   */
  async closeSession(sessionId: string): Promise<IChatSession> {
    try {
      const session = await ChatSession.findOne({ sessionId });
      if (!session) {
        throw new Error('Session not found');
      }

      await session.closeSession();
      logger.info(`Chat session closed: ${sessionId}`);
      return session;
    } catch (error) {
      logger.error('Error closing chat session:', error);
      throw new Error('Failed to close chat session');
    }
  }

  /**
   * Get session statistics
   */
  async getSessionStatistics(): Promise<any> {
    try {
      return await (ChatSession as any).getSessionStats();
    } catch (error) {
      logger.error('Error getting session statistics:', error);
      throw new Error('Failed to retrieve session statistics');
    }
  }

  /**
   * Cleanup expired sessions
   */
  async cleanupExpiredSessions(timeoutMinutes: number = 30): Promise<number> {
    try {
      const result = await (ChatSession as any).cleanupExpiredSessions(timeoutMinutes);
      logger.info(`Cleaned up ${result.modifiedCount} expired chat sessions`);
      return result.modifiedCount;
    } catch (error) {
      logger.error('Error cleaning up expired sessions:', error);
      throw new Error('Failed to cleanup expired sessions');
    }
  }

  /**
   * Search messages across sessions
   */
  async searchMessages(
    query: string, 
    adminId?: string, 
    limit: number = 50
  ): Promise<IChatMessage[]> {
    try {
      const searchQuery: any = {
        message: { $regex: query, $options: 'i' }
      };

      // If admin ID provided, only search sessions assigned to that admin
      if (adminId) {
        const adminSessions = await ChatSession.find({ assignedAdminId: adminId })
          .select('sessionId')
          .exec();
        const sessionIds = adminSessions.map(s => s.sessionId);
        searchQuery.sessionId = { $in: sessionIds };
      }

      const messages = await ChatMessage.find(searchQuery)
        .sort({ timestamp: -1 })
        .limit(limit)
        .populate('senderId', 'firstName lastName email role')
        .exec();

      return messages;
    } catch (error) {
      logger.error('Error searching messages:', error);
      throw new Error('Failed to search messages');
    }
  }

  /**
   * Private helper methods
   */
  private async ensureSessionExists(sessionId: string, userId?: string): Promise<void> {
    const existingSession = await ChatSession.findOne({ sessionId });
    if (!existingSession) {
      // Create a basic session if it doesn't exist
      await new ChatSession({
        sessionId,
        userId,
        isActive: true,
        lastActivity: new Date(),
        userInfo: {
          ipAddress: 'unknown',
          userAgent: 'unknown'
        }
      }).save();
    }
  }

  private async updateSessionActivity(sessionId: string): Promise<void> {
    await ChatSession.updateOne(
      { sessionId },
      { 
        lastActivity: new Date(),
        isActive: true
      }
    );
  }
}