import mongoose, { Document, Schema } from 'mongoose';

export interface IChatMessage extends Document {
  _id: string;
  sessionId: string;
  senderId?: string; // Admin user ID, null for anonymous users
  senderType: 'user' | 'admin';
  message: string;
  timestamp: Date;
  isRead: boolean;
  readBy: string[]; // Array of user IDs who read the message
  createdAt: Date;
  updatedAt: Date;

  // Methods
  markAsReadBy(userId: string): Promise<IChatMessage>;
  isReadBy(userId: string): boolean;
}

const chatMessageSchema = new Schema<IChatMessage>({
  sessionId: {
    type: String,
    required: [true, 'Session ID is required'],
    index: true
  },
  senderId: {
    type: String,
    ref: 'User',
    default: null // null for anonymous users
  },
  senderType: {
    type: String,
    enum: ['user', 'admin'],
    required: [true, 'Sender type is required']
  },
  message: {
    type: String,
    required: [true, 'Message content is required'],
    maxlength: [2000, 'Message cannot exceed 2000 characters']
  },
  timestamp: {
    type: Date,
    default: Date.now,
    required: true
  },
  isRead: {
    type: Boolean,
    default: false
  },
  readBy: [{
    type: String,
    ref: 'User'
  }]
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
chatMessageSchema.index({ sessionId: 1, timestamp: -1 });
chatMessageSchema.index({ sessionId: 1, isRead: 1 });
chatMessageSchema.index({ senderType: 1, timestamp: -1 });

// Method to mark message as read by a specific user
chatMessageSchema.methods.markAsReadBy = async function(this: IChatMessage, userId: string): Promise<IChatMessage> {
  if (!this.readBy.includes(userId)) {
    this.readBy.push(userId);
    this.isRead = true;
    await this.save();
  }
  return this;
};

// Method to check if message is read by a specific user
chatMessageSchema.methods.isReadBy = function(this: IChatMessage, userId: string): boolean {
  return this.readBy.includes(userId);
};

// Static method to get chat history for a session
chatMessageSchema.statics.getChatHistory = function(sessionId: string, limit: number = 50) {
  return this.find({ sessionId })
    .sort({ timestamp: -1 })
    .limit(limit)
    .populate('senderId', 'firstName lastName email role')
    .exec();
};

// Static method to mark all messages in a session as read by a user
chatMessageSchema.statics.markSessionAsRead = function(sessionId: string, userId: string) {
  return this.updateMany(
    { 
      sessionId, 
      readBy: { $ne: userId },
      senderType: { $ne: 'admin' } // Only mark user messages as read by admin
    },
    { 
      $push: { readBy: userId },
      $set: { isRead: true }
    }
  );
};

// Static method to get unread message count for a session
chatMessageSchema.statics.getUnreadCount = function(sessionId: string, userId: string) {
  return this.countDocuments({
    sessionId,
    readBy: { $ne: userId },
    senderType: { $ne: userId === 'admin' ? 'admin' : 'user' } // Count messages not from the requesting user
  });
};

export const ChatMessage = mongoose.model<IChatMessage>('ChatMessage', chatMessageSchema);