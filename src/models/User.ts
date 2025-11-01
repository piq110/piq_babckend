import mongoose, { Document, Schema } from 'mongoose';
import bcrypt from 'bcryptjs';

export interface IUser extends Document {
  _id: string;
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  role: 'marketer' | 'admin';
  status: 'pending' | 'active' | 'suspended' | 'revoked';
  emailVerified: boolean;
  emailVerificationToken?: string;
  emailVerificationExpires?: Date;
  passwordResetToken?: string;
  passwordResetExpires?: Date;
  lastLogin?: Date;
  // MFA fields
  mfaEnabled: boolean;
  mfaSecret?: string;
  mfaBackupCodes?: string[];
  mfaSetupCompleted: boolean;
  // KYC fields
  kycRequired: boolean;
  kycCompleted: boolean;
  kycSkipped: boolean;
  // Alpha stage tracking
  createdInAlphaStage: boolean;
  createdAt: Date;
  updatedAt: Date;
  
  // Methods
  comparePassword(candidatePassword: string): Promise<boolean>;
  generateEmailVerificationToken(): string;
  generatePasswordResetToken(): string;
  isSuperAdmin(): boolean;
  hasAdminAccess(): boolean;
  canBypassRestrictions(): boolean;
}

const userSchema = new Schema<IUser>({
  email: {
    type: String,
    required: [true, 'Email is required'],
    unique: true,
    lowercase: true,
    trim: true,
    match: [/^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/, 'Please enter a valid email']
  },
  password: {
    type: String,
    required: [true, 'Password is required'],
    minlength: [8, 'Password must be at least 8 characters long'],
    select: false // Don't include password in queries by default
  },
  firstName: {
    type: String,
    required: true
  },
  lastName: {
    type: String,
    required: true
  },
  role: {
    type: String,
    enum: ['marketer', 'admin'],
    default: 'marketer',
    required: true
  },
  status: {
    type: String,
    enum: ['pending', 'active', 'suspended', 'revoked'],
    default: 'pending',
    required: true
  },
  emailVerified: {
    type: Boolean,
    default: false
  },
  emailVerificationToken: {
    type: String,
    select: false
  },
  emailVerificationExpires: {
    type: Date,
    select: false
  },
  passwordResetToken: {
    type: String,
    select: false
  },
  passwordResetExpires: {
    type: Date,
    select: false
  },
  lastLogin: {
    type: Date
  },
  // MFA fields
  mfaEnabled: {
    type: Boolean,
    default: false
  },
  mfaSecret: {
    type: String,
    select: false // Don't include in queries by default
  },
  mfaBackupCodes: {
    type: [String],
    select: false // Don't include in queries by default
  },
  mfaSetupCompleted: {
    type: Boolean,
    default: false
  },
  // KYC fields
  kycRequired: {
    type: Boolean,
    default: true // KYC is required by default for marketers
  },
  kycCompleted: {
    type: Boolean,
    default: false
  },
  kycSkipped: {
    type: Boolean,
    default: false
  },
  // Alpha stage tracking
  createdInAlphaStage: {
    type: Boolean,
    default: false
  }
}, {
  timestamps: true,
  toJSON: {
    transform: function(doc, ret) {
      ret.id = ret._id;
      delete (ret as any)._id;
      delete (ret as any).__v;
      delete (ret as any).password;
      delete (ret as any).emailVerificationToken;
      delete (ret as any).emailVerificationExpires;
      delete (ret as any).passwordResetToken;
      delete (ret as any).passwordResetExpires;
      delete (ret as any).mfaSecret;
      delete (ret as any).mfaBackupCodes;
      return ret;
    }
  }
});

// Hash password before saving
userSchema.pre('save', async function(next) {
  if (!this.isModified('password')) return next();
  
  try {
    const salt = await bcrypt.genSalt(12);
    this.password = await bcrypt.hash(this.password, salt);
    next();
  } catch (error) {
    next(error as Error);
  }
});

// Compare password method
userSchema.methods.comparePassword = async function(candidatePassword: string): Promise<boolean> {
  return bcrypt.compare(candidatePassword, this.password);
};

// Generate email verification token
userSchema.methods.generateEmailVerificationToken = function(): string {
  const crypto = require('crypto');
  const token = crypto.randomBytes(32).toString('hex');
  
  this.emailVerificationToken = crypto.createHash('sha256').update(token).digest('hex');
  this.emailVerificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours
  
  return token;
};

// Generate password reset token
userSchema.methods.generatePasswordResetToken = function(): string {
  const crypto = require('crypto');
  const token = crypto.randomBytes(32).toString('hex');
  
  this.passwordResetToken = crypto.createHash('sha256').update(token).digest('hex');
  this.passwordResetExpires = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes
  
  return token;
};

// Check if user is super admin based on environment variables
userSchema.methods.isSuperAdmin = function(): boolean {
  const superAdminEmail = process.env.SUPER_ADMIN_EMAIL;
  return this.email === superAdminEmail;
};

// Static method to authenticate super admin with environment credentials
userSchema.statics.authenticateSuperAdmin = async function(email: string, password: string) {
  const superAdminEmail = process.env.SUPER_ADMIN_EMAIL;
  const superAdminPassword = process.env.SUPER_ADMIN_PASSWORD;
  
  if (!superAdminEmail || !superAdminPassword) {
    throw new Error('Super admin credentials not configured');
  }
  
  if (email !== superAdminEmail) {
    return null;
  }
  
  // Compare password with environment variable
  const bcrypt = require('bcryptjs');
  let isValidPassword = false;
  
  try {
    // Try to compare as hashed password first
    isValidPassword = await bcrypt.compare(password, superAdminPassword);
  } catch (error) {
    // If comparison fails, the env password might be plain text (development only)
    if (process.env.NODE_ENV === 'development') {
      isValidPassword = password === superAdminPassword;
    }
  }
  
  if (!isValidPassword) {
    return null;
  }
  
  // Create or find super admin user
  let superAdmin = await this.findOne({ email: superAdminEmail });
  
  if (!superAdmin) {
    // Create super admin user if it doesn't exist
    // Use plain password here as it will be hashed by pre-save middleware
    const plainPassword = process.env.NODE_ENV === 'development' ? superAdminPassword : password;
    
    superAdmin = new this({
      email: superAdminEmail,
      password: plainPassword, // Will be hashed by pre-save middleware
      firstName: 'Super',
      lastName: 'Admin',
      role: 'admin',
      status: 'active',
      emailVerified: true,
      mfaEnabled: false,
      kycRequired: false,
      kycCompleted: true,
      createdInAlphaStage: false
    });
    
    await superAdmin.save();
  } else {
    // Update last login
    superAdmin.lastLogin = new Date();
    await superAdmin.save();
  }
  
  return superAdmin;
};

// Static method to ensure super admin has unrestricted access
userSchema.statics.validateSuperAdminAccess = function(user: any): boolean {
  if (!user || !user.isSuperAdmin()) {
    return false;
  }
  
  // Super admin bypasses all restrictions
  return true;
};

// Method to check if user has admin privileges (including super admin)
userSchema.methods.hasAdminAccess = function(): boolean {
  return this.role === 'admin' || this.isSuperAdmin();
};

// Method to check if user can bypass authentication restrictions
userSchema.methods.canBypassRestrictions = function(): boolean {
  return this.isSuperAdmin();
};

// Index for performance (email already has unique index)
userSchema.index({ emailVerificationToken: 1 });
userSchema.index({ passwordResetToken: 1 });

export const User = mongoose.model<IUser>('User', userSchema);