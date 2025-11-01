import { Server as SocketIOServer, Socket } from 'socket.io';
import { Server as HTTPServer } from 'http';
import { AuthenticatedSocket, socketAuthMiddleware } from '../../middleware/socketAuth';
import { ChatService } from './chatService';
import { ChatSession } from '../../models/ChatSession';
import { logger } from '../../utils/logger';
import { v4 as uuidv4 } from 'uuid';

interface ChatSocketData {
  sessionId: string;
  userId?: string;
  isAdmin: boolean;
  isSuperAdmin: boolean;
}

interface ChatServer {
  initialize(server: HTTPServer): SocketIOServer;
  handleConnection(socket: AuthenticatedSocket): void;
  sendMessageToAdmins(message: any): void;
  sendMessageToUser(sessionId: string, message: any): void;
  broadcastToAdmins(event: string, data: any): void;
  getConnectedUsers(): Map<string, AuthenticatedSocket>;
  getConnectedAdmins(): Map<string, AuthenticatedSocket>;
}

class ChatSocketServer implements ChatServer {
  private io: SocketIOServer | null = null;
  private connectedUsers = new Map<string, AuthenticatedSocket>();
  private connectedAdmins = new Map<string, AuthenticatedSocket>();
  private userSessions = new Map<string, string>(); // sessionId -> socketId
  private chatService: ChatService;

  constructor() {
    this.chatService = new ChatService();
  }

  initialize(server: HTTPServer): SocketIOServer {
    this.io = new SocketIOServer(server, {
      cors: {
        origin: process.env.NODE_ENV === 'production' 
          ? process.env.FRONTEND_URL 
          : ['http://localhost:3002', 'http://localhost:3000', 'http://localhost:5173', 'http://localhost:4173'],
        credentials: true,
        methods: ['GET', 'POST']
      },
      transports: ['websocket', 'polling'],
      allowEIO3: true
    });

    // Apply authentication middleware first
    this.io.use(socketAuthMiddleware);

    // Apply session initialization middleware
    this.io.use(async (socket: AuthenticatedSocket, next) => {
      try {
        // Generate session ID for anonymous users or use user ID for authenticated users
        const sessionId = socket.userId || socket.handshake.query.sessionId as string || uuidv4();
        
        socket.data = {
          sessionId,
          userId: socket.userId,
          isAdmin: socket.isAdmin || false,
          isSuperAdmin: socket.isSuperAdmin || false
        } as ChatSocketData;

        // Create or update session in database
        const sessionInfo = {
          ipAddress: socket.handshake.address || 'unknown',
          userAgent: socket.handshake.headers['user-agent'] || 'unknown'
        };

        await this.chatService.createOrUpdateSession(sessionId, sessionInfo, socket.userId);

        logger.info(`Chat socket initialized: ${socket.id}, sessionId: ${sessionId}, isAdmin: ${socket.isAdmin}`);
        next();
      } catch (error) {
        logger.error('Chat socket initialization error:', error);
        next(new Error('Chat initialization failed'));
      }
    });

    // Handle connections
    this.io.on('connection', (socket: AuthenticatedSocket) => {
      this.handleConnection(socket);
    });

    logger.info('Chat Socket.IO server initialized');
    return this.io;
  }

  handleConnection(socket: AuthenticatedSocket): void {
    const { sessionId, userId, isAdmin, isSuperAdmin } = socket.data as ChatSocketData;

    // Store socket connection
    if (isAdmin || isSuperAdmin) {
      this.connectedAdmins.set(socket.id, socket);
      socket.join('admins'); // Join admin room for broadcasting
      logger.info(`Admin connected to chat: ${socket.id}, userId: ${userId}`);
    } else {
      this.connectedUsers.set(socket.id, socket);
      this.userSessions.set(sessionId, socket.id);
      socket.join(`user_${sessionId}`); // Join user-specific room
      logger.info(`User connected to chat: ${socket.id}, sessionId: ${sessionId}`);
    }

    // Emit connection confirmation with additional info
    socket.emit('chat:connected', {
      sessionId,
      isAdmin: isAdmin || isSuperAdmin,
      timestamp: new Date(),
      onlineAdmins: isAdmin || isSuperAdmin ? [] : this.getOnlineAdmins().length,
      connectionStats: isAdmin || isSuperAdmin ? this.getConnectionStats() : undefined
    });

    // Notify admins of new user connection (if not admin)
    if (!isAdmin && !isSuperAdmin) {
      this.broadcastToAdmins('chat:user_connected', {
        sessionId,
        userId,
        timestamp: new Date()
      });
    }

    // Notify other admins of admin connection
    if (isAdmin || isSuperAdmin) {
      this.broadcastToAdmins('chat:admin_connected', {
        adminId: userId,
        adminName: socket.user?.firstName || 'Admin',
        timestamp: new Date()
      });
    }

    // Handle user messages
    socket.on('chat:user_message', async (data) => {
      try {
        await this.handleUserMessage(socket, data);
      } catch (error) {
        logger.error('Error handling user message:', error);
        socket.emit('chat:error', { message: 'Failed to send message' });
      }
    });

    // Handle admin messages
    socket.on('chat:admin_message', async (data) => {
      try {
        if (!isAdmin && !isSuperAdmin) {
          socket.emit('chat:error', { message: 'Admin access required' });
          return;
        }
        await this.handleAdminMessage(socket, data);
      } catch (error) {
        logger.error('Error handling admin message:', error);
        socket.emit('chat:error', { message: 'Failed to send message' });
      }
    });

    // Handle typing indicators
    socket.on('chat:typing', (data) => {
      this.handleTypingIndicator(socket, data);
    });

    // Handle admin joining specific chat session
    socket.on('chat:admin_join_session', (data) => {
      if (isAdmin || isSuperAdmin) {
        socket.join(`user_${data.sessionId}`);
        logger.info(`Admin ${socket.id} joined session: ${data.sessionId}`);
      }
    });

    // Handle admin leaving specific chat session
    socket.on('chat:admin_leave_session', (data) => {
      if (isAdmin || isSuperAdmin) {
        socket.leave(`user_${data.sessionId}`);
        logger.info(`Admin ${socket.id} left session: ${data.sessionId}`);
      }
    });

    // Handle online status updates
    socket.on('chat:update_status', (data) => {
      this.handleStatusUpdate(socket, data);
    });

    // Handle message read receipts
    socket.on('chat:message_read', async (data) => {
      try {
        if (data.messageId && userId) {
          await this.chatService.markMessagesAsRead(sessionId, userId);
          
          // Notify other participants about read status
          if (isAdmin || isSuperAdmin) {
            this.io?.to(`user_${sessionId}`).emit('chat:message_read_by_admin', {
              messageId: data.messageId,
              readBy: userId
            });
          } else {
            this.broadcastToAdmins('chat:message_read_by_user', {
              sessionId,
              messageId: data.messageId,
              readBy: userId
            });
          }
        }
      } catch (error) {
        logger.error('Error handling message read receipt:', error);
      }
    });

    // Handle session activity ping
    socket.on('chat:ping', () => {
      socket.emit('chat:pong', { timestamp: new Date() });
      this.updateSessionActivity(sessionId);
    });

    // Handle admin request for active sessions
    socket.on('chat:get_active_sessions', async () => {
      if (isAdmin || isSuperAdmin) {
        try {
          const activeSessions = await this.chatService.getActiveSessions();
          socket.emit('chat:active_sessions', activeSessions);
        } catch (error) {
          logger.error('Error getting active sessions:', error);
          socket.emit('chat:error', { message: 'Failed to get active sessions' });
        }
      }
    });

    // Handle file upload notifications (for future file sharing)
    socket.on('chat:file_upload_start', (data) => {
      if (isAdmin || isSuperAdmin) {
        this.io?.to(`user_${data.sessionId}`).emit('chat:admin_uploading_file', {
          fileName: data.fileName,
          fileSize: data.fileSize
        });
      } else {
        this.broadcastToAdmins('chat:user_uploading_file', {
          sessionId,
          fileName: data.fileName,
          fileSize: data.fileSize
        });
      }
    });

    // Handle disconnection
    socket.on('disconnect', () => {
      this.handleDisconnection(socket);
    });
  }

  private async handleUserMessage(socket: AuthenticatedSocket, data: any): Promise<void> {
    const { sessionId, userId } = socket.data as ChatSocketData;
    
    logger.info(`Handling user message: sessionId=${sessionId}, userId=${userId}, message=${data.message}`);
    
    if (!data.message || typeof data.message !== 'string') {
      logger.error('Invalid message format received');
      socket.emit('chat:error', { message: 'Invalid message format' });
      return;
    }

    try {
      // Save message to database
      const savedMessage = await this.chatService.saveMessage({
        sessionId,
        senderId: userId,
        senderType: 'user',
        message: data.message.trim(),
        timestamp: new Date(),
        isRead: false
      });

      logger.info(`Message saved to database: ${savedMessage._id}`);

      // Broadcast to all admins
      this.broadcastToAdmins('chat:new_user_message', {
        sessionId,
        message: savedMessage,
        userInfo: {
          userId,
          sessionId
        }
      });

      logger.info(`Message broadcast to admins: ${this.connectedAdmins.size} admins`);

      // Confirm message sent to user
      socket.emit('chat:message_sent', {
        messageId: savedMessage._id,
        timestamp: savedMessage.timestamp
      });

      logger.info(`User message saved and broadcast: sessionId=${sessionId}, messageId=${savedMessage._id}`);
    } catch (error) {
      logger.error('Error handling user message:', error);
      socket.emit('chat:error', { message: 'Failed to save message' });
    }
  }

  private async handleAdminMessage(socket: AuthenticatedSocket, data: any): Promise<void> {
    const { userId } = socket.data as ChatSocketData;
    
    logger.info(`Handling admin message: sessionId=${data.sessionId}, userId=${userId}, message=${data.message}`);
    
    if (!data.message || !data.sessionId || typeof data.message !== 'string') {
      logger.error('Invalid admin message format received');
      socket.emit('chat:error', { message: 'Invalid message format or missing sessionId' });
      return;
    }

    try {
      // Save message to database
      const savedMessage = await this.chatService.saveMessage({
        sessionId: data.sessionId,
        senderId: userId,
        senderType: 'admin',
        message: data.message.trim(),
        timestamp: new Date(),
        isRead: false
      });

      logger.info(`Admin message saved to database: ${savedMessage._id}`);

      // Send to specific user session (excluding the sender)
      socket.to(`user_${data.sessionId}`).emit('chat:admin_message', {
        message: savedMessage,
        adminInfo: {
          userId,
          name: socket.user?.firstName || 'Admin'
        }
      });

      logger.info(`Admin message sent to user session: user_${data.sessionId}`);

      // Also notify other admins about the admin message (excluding the sender)
      socket.to('admins').emit('chat:admin_message_sent', {
        sessionId: data.sessionId,
        message: savedMessage,
        adminInfo: {
          userId,
          name: socket.user?.firstName || 'Admin'
        }
      });

      // Confirm message sent to admin
      socket.emit('chat:message_sent', {
        messageId: savedMessage._id,
        timestamp: savedMessage.timestamp,
        sessionId: data.sessionId
      });

      logger.info(`Admin message saved and sent: sessionId=${data.sessionId}, messageId=${savedMessage._id}`);
    } catch (error) {
      logger.error('Error handling admin message:', error);
      socket.emit('chat:error', { message: 'Failed to save admin message' });
    }
  }

  private handleTypingIndicator(socket: AuthenticatedSocket, data: any): void {
    const { sessionId, isAdmin, isSuperAdmin } = socket.data as ChatSocketData;
    
    if (isAdmin || isSuperAdmin) {
      // Admin typing - send to specific user
      if (data.sessionId) {
        this.io?.to(`user_${data.sessionId}`).emit('chat:admin_typing', {
          isTyping: data.isTyping,
          adminName: socket.user?.firstName || 'Admin'
        });
      }
    } else {
      // User typing - send to all admins
      this.broadcastToAdmins('chat:user_typing', {
        sessionId,
        isTyping: data.isTyping
      });
    }
  }

  private handleDisconnection(socket: AuthenticatedSocket): void {
    const { sessionId, isAdmin, isSuperAdmin } = socket.data as ChatSocketData;

    if (isAdmin || isSuperAdmin) {
      this.connectedAdmins.delete(socket.id);
      logger.info(`Admin disconnected from chat: ${socket.id}`);
    } else {
      this.connectedUsers.delete(socket.id);
      this.userSessions.delete(sessionId);
      logger.info(`User disconnected from chat: ${socket.id}, sessionId: ${sessionId}`);
      
      // Notify admins of user disconnection
      this.broadcastToAdmins('chat:user_disconnected', { sessionId });
    }
  }

  sendMessageToAdmins(message: any): void {
    this.broadcastToAdmins('chat:system_message', message);
  }

  sendMessageToUser(sessionId: string, message: any): void {
    this.io?.to(`user_${sessionId}`).emit('chat:system_message', message);
  }

  broadcastToAdmins(event: string, data: any): void {
    this.io?.to('admins').emit(event, data);
  }

  getConnectedUsers(): Map<string, AuthenticatedSocket> {
    return this.connectedUsers;
  }

  getConnectedAdmins(): Map<string, AuthenticatedSocket> {
    return this.connectedAdmins;
  }

  /**
   * Additional helper methods
   */
  private handleStatusUpdate(socket: AuthenticatedSocket, data: any): void {
    const { sessionId, isAdmin, isSuperAdmin } = socket.data as ChatSocketData;
    
    if (isAdmin || isSuperAdmin) {
      // Admin status update - notify users in assigned sessions
      if (data.sessionId) {
        this.io?.to(`user_${data.sessionId}`).emit('chat:admin_status_update', {
          status: data.status,
          adminName: socket.user?.firstName || 'Admin'
        });
      }
    } else {
      // User status update - notify admins
      this.broadcastToAdmins('chat:user_status_update', {
        sessionId,
        status: data.status
      });
    }
  }

  private async updateSessionActivity(sessionId: string): Promise<void> {
    try {
      await this.chatService.createOrUpdateSession(sessionId, {
        ipAddress: 'ping',
        userAgent: 'ping'
      });
    } catch (error) {
      logger.error('Error updating session activity:', error);
    }
  }

  /**
   * Broadcast system messages to all connected clients
   */
  broadcastSystemMessage(message: string, data?: any): void {
    this.io?.emit('chat:system_announcement', {
      message,
      data,
      timestamp: new Date()
    });
  }

  /**
   * Get connection statistics
   */
  getConnectionStats(): any {
    return {
      connectedUsers: this.connectedUsers.size,
      connectedAdmins: this.connectedAdmins.size,
      totalConnections: this.connectedUsers.size + this.connectedAdmins.size,
      activeSessions: this.userSessions.size
    };
  }

  /**
   * Force disconnect a user session (admin function)
   */
  disconnectUserSession(sessionId: string): boolean {
    const socketId = this.userSessions.get(sessionId);
    if (socketId) {
      const socket = this.connectedUsers.get(socketId);
      if (socket) {
        socket.emit('chat:force_disconnect', {
          reason: 'Session terminated by administrator'
        });
        socket.disconnect(true);
        return true;
      }
    }
    return false;
  }

  /**
   * Send notification to specific admin
   */
  notifyAdmin(adminId: string, event: string, data: any): boolean {
    for (const [socketId, socket] of this.connectedAdmins) {
      if (socket.userId === adminId) {
        socket.emit(event, data);
        return true;
      }
    }
    return false;
  }

  /**
   * Get online admins list
   */
  getOnlineAdmins(): Array<{ userId: string; name: string; socketId: string }> {
    const onlineAdmins: Array<{ userId: string; name: string; socketId: string }> = [];
    
    for (const [socketId, socket] of this.connectedAdmins) {
      if (socket.userId && socket.user) {
        onlineAdmins.push({
          userId: socket.userId,
          name: `${socket.user.firstName || ''} ${socket.user.lastName || ''}`.trim() || 'Admin',
          socketId
        });
      }
    }
    
    return onlineAdmins;
  }
}

// Export singleton instance
export const chatSocketServer = new ChatSocketServer();
export { ChatServer, ChatSocketData, ChatSocketServer };