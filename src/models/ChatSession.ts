import mongoose, { Document, Schema } from 'mongoose';

export interface IChatSession extends Document {
  _id: string;
  sessionId: string;
  userId?: string; // If user is logged in
  isActive: boolean;
  lastActivity: Date;
  userInfo: {
    ipAddress: string;
    userAgent: string;
    location?: string;
  };
  assignedAdminId?: string;
  createdAt: Date;
  closedAt?: Date;
  updatedAt: Date;

  // Methods
  updateActivity(): Promise<IChatSession>;
  assignToAdmin(adminId: string): Promise<IChatSession>;
  closeSession(): Promise<IChatSession>;
  isExpired(timeoutMinutes?: number): boolean;
}

const chatSessionSchema = new Schema<IChatSession>({
  sessionId: {
    type: String,
    required: [true, 'Session ID is required'],
    unique: true,
    index: true
  },
  userId: {
    type: String,
    ref: 'User',
    default: null // null for anonymous users
  },
  isActive: {
    type: Boolean,
    default: true,
    index: true
  },
  lastActivity: {
    type: Date,
    default: Date.now,
    required: true,
    index: true
  },
  userInfo: {
    ipAddress: {
      type: String,
      required: true
    },
    userAgent: {
      type: String,
      required: true
    },
    location: {
      type: String,
      default: null
    }
  },
  assignedAdminId: {
    type: String,
    ref: 'User',
    default: null
  },
  closedAt: {
    type: Date,
    default: null
  }
}, {
  timestamps: true,
  toJSON: {
    transform: function(doc, ret) {
      ret.id = ret._id;
      delete (ret as any)._id;
      delete (ret as any).__v;
      return ret;
    }
  }
});

// Compound indexes for performance
chatSessionSchema.index({ isActive: 1, lastActivity: -1 });
chatSessionSchema.index({ assignedAdminId: 1, isActive: 1 });
chatSessionSchema.index({ userId: 1, isActive: 1 });

// Method to update last activity timestamp
chatSessionSchema.methods.updateActivity = async function(this: IChatSession): Promise<IChatSession> {
  this.lastActivity = new Date();
  await this.save();
  return this;
};

// Method to assign session to an admin
chatSessionSchema.methods.assignToAdmin = async function(this: IChatSession, adminId: string): Promise<IChatSession> {
  this.assignedAdminId = adminId;
  await this.save();
  return this;
};

// Method to close the session
chatSessionSchema.methods.closeSession = async function(this: IChatSession): Promise<IChatSession> {
  this.isActive = false;
  this.closedAt = new Date();
  await this.save();
  return this;
};

// Method to check if session is expired
chatSessionSchema.methods.isExpired = function(this: IChatSession, timeoutMinutes: number = 30): boolean {
  const timeoutMs = timeoutMinutes * 60 * 1000;
  const now = new Date();
  return (now.getTime() - this.lastActivity.getTime()) > timeoutMs;
};

// Static method to get active sessions
chatSessionSchema.statics.getActiveSessions = function(adminId?: string) {
  const query: any = { isActive: true };
  if (adminId) {
    query.assignedAdminId = adminId;
  }
  
  return this.find(query)
    .sort({ lastActivity: -1 })
    .populate('userId', 'firstName lastName email')
    .populate('assignedAdminId', 'firstName lastName email')
    .exec();
};

// Static method to find or create session
chatSessionSchema.statics.findOrCreateSession = async function(
  sessionId: string, 
  userInfo: { ipAddress: string; userAgent: string; location?: string },
  userId?: string
) {
  let session = await this.findOne({ sessionId });
  
  if (!session) {
    session = new this({
      sessionId,
      userId,
      userInfo,
      isActive: true,
      lastActivity: new Date()
    });
    await session.save();
  } else if (!session.isActive) {
    // Reactivate closed session
    session.isActive = true;
    session.lastActivity = new Date();
    session.closedAt = null;
    if (userId && !session.userId) {
      session.userId = userId;
    }
    await session.save();
  } else {
    // Update existing active session
    session.lastActivity = new Date();
    if (userId && !session.userId) {
      session.userId = userId;
    }
    await session.save();
  }
  
  return session;
};

// Static method to cleanup expired sessions
chatSessionSchema.statics.cleanupExpiredSessions = function(timeoutMinutes: number = 30) {
  const timeoutMs = timeoutMinutes * 60 * 1000;
  const cutoffTime = new Date(Date.now() - timeoutMs);
  
  return this.updateMany(
    { 
      isActive: true,
      lastActivity: { $lt: cutoffTime }
    },
    { 
      isActive: false,
      closedAt: new Date()
    }
  );
};

// Static method to get session statistics
chatSessionSchema.statics.getSessionStats = function() {
  return Promise.all([
    this.countDocuments({ isActive: true }),
    this.countDocuments({ isActive: false }),
    this.countDocuments({ assignedAdminId: { $ne: null }, isActive: true }),
    this.aggregate([
      { $match: { isActive: true } },
      { $group: { _id: '$assignedAdminId', count: { $sum: 1 } } }
    ])
  ]).then(([active, closed, assigned, byAdmin]) => ({
    activeSessions: active,
    closedSessions: closed,
    assignedSessions: assigned,
    sessionsByAdmin: byAdmin
  }));
};

export const ChatSession = mongoose.model<IChatSession>('ChatSession', chatSessionSchema);