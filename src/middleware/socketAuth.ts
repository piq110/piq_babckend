import { Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import { User } from '../models/User';
import { logger } from '../utils/logger';

interface AuthenticatedSocket extends Socket {
  userId?: string;
  user?: any;
  isAdmin?: boolean;
  isSuperAdmin?: boolean;
}

interface SocketAuthMiddleware {
  (socket: AuthenticatedSocket, next: (err?: Error) => void): void;
}

/**
 * Socket.IO authentication middleware
 * Validates JWT tokens and sets user information on the socket
 */
export const socketAuthMiddleware: SocketAuthMiddleware = async (socket, next) => {
  try {
    const token = socket.handshake.auth.token || socket.handshake.headers.authorization?.replace('Bearer ', '');
    
    logger.info(`Socket auth attempt: ${socket.id}, token present: ${!!token}`);
    
    if (!token) {
      // Allow anonymous connections for chat functionality
      logger.info(`Anonymous socket connection allowed: ${socket.id}`);
      return next();
    }

    // Verify JWT token
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as any;
    logger.info(`JWT decoded successfully for socket: ${socket.id}, userId: ${decoded.userId}`);
    
    // Find user in database
    const user = await User.findById(decoded.userId);
    if (!user) {
      logger.warn(`Socket authentication failed: User not found for token, userId: ${decoded.userId}`);
      return next(new Error('Authentication failed: User not found'));
    }

    // Check if user is super admin
    const isSuperAdmin = user.isSuperAdmin();
    
    // Attach user information to socket
    socket.userId = user._id.toString();
    socket.user = user;
    socket.isAdmin = user.role === 'admin' || isSuperAdmin;
    socket.isSuperAdmin = isSuperAdmin;

    logger.info(`Authenticated socket connection: ${socket.id} for user: ${user.email}, isAdmin: ${socket.isAdmin}`);
    next();
  } catch (error) {
    logger.error('Socket authentication error:', error);
    logger.error('Error details:', {
      name: error instanceof Error ? error.name : 'Unknown',
      message: error instanceof Error ? error.message : 'Unknown error',
      stack: error instanceof Error ? error.stack : undefined
    });
    // Still allow connection but without authentication
    logger.info(`Allowing anonymous connection due to auth error: ${socket.id}`);
    next();
  }
};

/**
 * Middleware to require admin authentication for Socket.IO events
 */
export const requireAdminSocket = (socket: AuthenticatedSocket, next: (err?: Error) => void) => {
  if (!socket.isAdmin) {
    logger.warn(`Admin access denied for socket: ${socket.id}`);
    return next(new Error('Admin access required'));
  }
  next();
};

/**
 * Middleware to require super admin authentication for Socket.IO events
 */
export const requireSuperAdminSocket = (socket: AuthenticatedSocket, next: (err?: Error) => void) => {
  if (!socket.isSuperAdmin) {
    logger.warn(`Super admin access denied for socket: ${socket.id}`);
    return next(new Error('Super admin access required'));
  }
  next();
};

export { AuthenticatedSocket };