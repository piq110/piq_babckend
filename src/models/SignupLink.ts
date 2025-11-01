import mongoose, { Document, Schema } from 'mongoose';
import crypto from 'crypto';

export interface ISignupLink extends Document {
  _id: string;
  token: string;
  signupUrl?: string; // Store the full signup URL for easy access
  adminId: string;
  userData: {
    email: string;
    firstName: string;
    lastName: string;
    role: 'marketer' | 'admin';
  };
  isUsed: boolean;
  usedBy?: string;
  usedAt?: Date;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;

  // Methods
  generateToken(): string;
  validateToken(token: string): boolean;
  markAsUsed(userId: string): Promise<ISignupLink>;
  isExpired(): boolean;
  isValid(): boolean;
}

const signupLinkSchema = new Schema<ISignupLink>({
  token: {
    type: String,
    required: [true, 'Token is required'],
    unique: true,
    index: true
  },
  signupUrl: {
    type: String,
    required: false // Optional field to store the full signup URL
  },
  adminId: {
    type: String,
    ref: 'User',
    required: [true, 'Admin ID is required'],
    index: true
  },
  userData: {
    email: {
      type: String,
      required: [true, 'Email is required'],
      lowercase: true,
      trim: true,
      match: [/^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/, 'Please enter a valid email']
    },
    firstName: {
      type: String,
      required: [true, 'First name is required'],
      trim: true
    },
    lastName: {
      type: String,
      required: [true, 'Last name is required'],
      trim: true
    },
    role: {
      type: String,
      enum: ['marketer', 'admin'],
      default: 'marketer',
      required: true
    }
  },
  isUsed: {
    type: Boolean,
    default: false,
    index: true
  },
  usedBy: {
    type: String,
    ref: 'User',
    default: null
  },
  usedAt: {
    type: Date,
    default: null
  },
  expiresAt: {
    type: Date,
    required: [true, 'Expiration date is required'],
    index: true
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
signupLinkSchema.index({ adminId: 1, createdAt: -1 });
signupLinkSchema.index({ isUsed: 1, expiresAt: 1 });
signupLinkSchema.index({ 'userData.email': 1 });

// Method to generate a secure token
signupLinkSchema.methods.generateToken = function(): string {
  const token = crypto.randomBytes(32).toString('hex');
  this.token = crypto.createHash('sha256').update(token).digest('hex');
  return token; // Return the unhashed token for the URL
};

// Method to validate a token
signupLinkSchema.methods.validateToken = function(token: string): boolean {
  const hashedToken = crypto.createHash('sha256').update(token).digest('hex');
  return this.token === hashedToken;
};

// Method to mark the link as used
signupLinkSchema.methods.markAsUsed = async function(this: ISignupLink, userId: string): Promise<ISignupLink> {
  this.isUsed = true;
  this.usedBy = userId;
  this.usedAt = new Date();
  await this.save();
  return this;
};

// Method to check if the link is expired
signupLinkSchema.methods.isExpired = function(): boolean {
  return new Date() > this.expiresAt;
};

// Method to check if the link is valid (not used and not expired)
signupLinkSchema.methods.isValid = function(): boolean {
  return !this.isUsed && !this.isExpired();
};

// Static method to create a new signup link
signupLinkSchema.statics.createSignupLink = async function(
  adminId: string,
  userData: {
    email: string;
    firstName: string;
    lastName: string;
    role: 'marketer' | 'admin';
  },
  expirationHours: number = 72 // Default 3 days
) {
  const signupLink = new this({
    adminId,
    userData,
    expiresAt: new Date(Date.now() + expirationHours * 60 * 60 * 1000)
  });

  const token = signupLink.generateToken();
  await signupLink.save();
  
  return { signupLink, token };
};

// Static method to find and validate a signup link by token
signupLinkSchema.statics.findByToken = async function(token: string) {
  const hashedToken = crypto.createHash('sha256').update(token).digest('hex');
  const signupLink = await this.findOne({ token: hashedToken });
  
  if (!signupLink) {
    return null;
  }
  
  return signupLink;
};

// Static method to get signup links for an admin
signupLinkSchema.statics.getAdminLinks = function(
  adminId: string, 
  includeUsed: boolean = true,
  includeExpired: boolean = true
) {
  const query: any = { adminId };
  
  if (!includeUsed) {
    query.isUsed = false;
  }
  
  if (!includeExpired) {
    query.expiresAt = { $gt: new Date() };
  }
  
  return this.find(query)
    .sort({ createdAt: -1 })
    .populate('adminId', 'firstName lastName email')
    .populate('usedBy', 'firstName lastName email')
    .exec();
};

// Static method to cleanup expired links
signupLinkSchema.statics.cleanupExpiredLinks = function(daysOld: number = 30) {
  const cutoffDate = new Date(Date.now() - daysOld * 24 * 60 * 60 * 1000);
  
  return this.deleteMany({
    $or: [
      { expiresAt: { $lt: new Date() }, isUsed: false }, // Expired and unused
      { createdAt: { $lt: cutoffDate }, isUsed: true }   // Old and used
    ]
  });
};

// Static method to get signup link statistics
signupLinkSchema.statics.getLinkStats = function(adminId?: string) {
  const matchStage: any = {};
  if (adminId) {
    matchStage.adminId = adminId;
  }
  
  return this.aggregate([
    { $match: matchStage },
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        used: { $sum: { $cond: ['$isUsed', 1, 0] } },
        expired: { 
          $sum: { 
            $cond: [
              { $and: [{ $lt: ['$expiresAt', new Date()] }, { $eq: ['$isUsed', false] }] }, 
              1, 
              0
            ] 
          } 
        },
        active: { 
          $sum: { 
            $cond: [
              { $and: [{ $gt: ['$expiresAt', new Date()] }, { $eq: ['$isUsed', false] }] }, 
              1, 
              0
            ] 
          } 
        }
      }
    }
  ]).then(results => results[0] || { total: 0, used: 0, expired: 0, active: 0 });
};

// Pre-save middleware to ensure token is set
signupLinkSchema.pre('save', function(next) {
  if (!this.token && this.isNew) {
    this.generateToken();
  }
  next();
});

export const SignupLink = mongoose.model<ISignupLink>('SignupLink', signupLinkSchema);