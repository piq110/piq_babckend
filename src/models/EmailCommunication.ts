import mongoose, { Document, Schema, Model } from 'mongoose';

export interface IEmailCommunication extends Document {
  _id: string;
  leadId: string;
  marketerId: string;
  productId: string;
  assignmentId: string;
  sentAt: Date;
  emailSubject?: string;
  campaignId?: string;
  metadata: Record<string, any>;
  createdAt: Date;
  updatedAt: Date;

  // Methods
  updateMetadata(newMetadata: Record<string, any>): Promise<IEmailCommunication>;
}

export interface IEmailCommunicationModel extends Model<IEmailCommunication> {
  recordCommunication(leadId: string, marketerId: string, productId: string, assignmentId: string, emailSubject?: string, campaignId?: string, metadata?: Record<string, any>): Promise<IEmailCommunication>;
  hasLeadBeenContactedForProduct(leadId: string, productId: string): Promise<boolean>;
  getLeadCommunicationHistory(leadId: string): Promise<IEmailCommunication[]>;
  getMarketerCommunications(marketerId: string, productId?: string, limit?: number, skip?: number): Promise<IEmailCommunication[]>;
  getProductCommunications(productId: string, limit?: number, skip?: number): Promise<IEmailCommunication[]>;
  getEmailedLeadsForProduct(productId: string): Promise<string[]>;
  canContactLead(leadId: string, productId: string): Promise<{ canContact: boolean; reason?: string; lastContact?: Date }>;
  getCommunicationStats(productId?: string, marketerId?: string, dateFrom?: Date, dateTo?: Date): Promise<any>;
  getCommunicationTimeline(productId?: string, marketerId?: string, days?: number): Promise<any[]>;
  getTopMarketers(productId?: string, limit?: number, dateFrom?: Date, dateTo?: Date): Promise<any[]>;
}

const emailCommunicationSchema = new Schema<IEmailCommunication>({
  leadId: {
    type: String,
    ref: 'LeadContact',
    required: [true, 'Lead ID is required'],
    index: true
  },
  marketerId: {
    type: String,
    ref: 'User',
    required: [true, 'Marketer ID is required'],
    index: true
  },
  productId: {
    type: String,
    ref: 'Product',
    required: [true, 'Product ID is required'],
    index: true
  },
  assignmentId: {
    type: String,
    ref: 'LeadAssignment',
    required: [true, 'Assignment ID is required'],
    index: true
  },
  sentAt: {
    type: Date,
    default: Date.now,
    required: true,
    index: true
  },
  emailSubject: {
    type: String,
    trim: true,
    maxlength: [200, 'Email subject cannot exceed 200 characters']
  },
  campaignId: {
    type: String,
    trim: true,
    maxlength: [100, 'Campaign ID cannot exceed 100 characters']
  },
  metadata: {
    type: Schema.Types.Mixed,
    default: {}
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

// Compound indexes for performance and business logic
emailCommunicationSchema.index({ leadId: 1, productId: 1 }); // Track communications per lead per product
emailCommunicationSchema.index({ marketerId: 1, sentAt: -1 });
emailCommunicationSchema.index({ productId: 1, sentAt: -1 });
emailCommunicationSchema.index({ assignmentId: 1 }, { unique: true }); // One communication per assignment
emailCommunicationSchema.index({ campaignId: 1, sentAt: -1 });

// Method to update metadata
emailCommunicationSchema.methods.updateMetadata = async function(
  this: IEmailCommunication,
  newMetadata: Record<string, any>
): Promise<IEmailCommunication> {
  this.metadata = { ...this.metadata, ...newMetadata };
  await this.save();
  return this;
};

// Static method to record email communication
emailCommunicationSchema.statics.recordCommunication = async function(
  leadId: string,
  marketerId: string,
  productId: string,
  assignmentId: string,
  emailSubject?: string,
  campaignId?: string,
  metadata?: Record<string, any>
) {
  // Check if communication already exists for this assignment
  const existingCommunication = await this.findOne({ assignmentId });
  if (existingCommunication) {
    throw new Error('Communication already recorded for this assignment');
  }
  
  const communication = new this({
    leadId,
    marketerId,
    productId,
    assignmentId,
    sentAt: new Date(),
    emailSubject,
    campaignId,
    metadata: metadata || {}
  });
  
  await communication.save();
  return communication;
};

// Static method to check if lead has been contacted for a product
emailCommunicationSchema.statics.hasLeadBeenContactedForProduct = async function(
  leadId: string,
  productId: string
): Promise<boolean> {
  const communication = await this.findOne({ leadId, productId });
  return !!communication;
};

// Static method to get communication history for a lead
emailCommunicationSchema.statics.getLeadCommunicationHistory = function(leadId: string) {
  return this.find({ leadId })
    .sort({ sentAt: -1 })
    .populate('marketerId', 'firstName lastName email')
    .populate('productId', 'name category')
    .populate('assignmentId')
    .exec();
};

// Static method to get communications for a marketer
emailCommunicationSchema.statics.getMarketerCommunications = function(
  marketerId: string,
  productId?: string,
  limit?: number,
  skip?: number
) {
  const query: any = { marketerId };
  if (productId) {
    query.productId = productId;
  }
  
  const queryBuilder = this.find(query)
    .sort({ sentAt: -1 })
    .populate('leadId', 'email firstName lastName phone company')
    .populate('productId', 'name category');
  
  if (skip) queryBuilder.skip(skip);
  if (limit) queryBuilder.limit(limit);
  
  return queryBuilder.exec();
};

// Static method to get communications for a product
emailCommunicationSchema.statics.getProductCommunications = function(
  productId: string,
  limit?: number,
  skip?: number
) {
  const queryBuilder = this.find({ productId })
    .sort({ sentAt: -1 })
    .populate('leadId', 'email firstName lastName phone company')
    .populate('marketerId', 'firstName lastName email');
  
  if (skip) queryBuilder.skip(skip);
  if (limit) queryBuilder.limit(limit);
  
  return queryBuilder.exec();
};

// Static method to get leads that have been emailed for a product
emailCommunicationSchema.statics.getEmailedLeadsForProduct = function(productId: string) {
  return this.find({ productId }).distinct('leadId');
};

// Static method to prevent duplicate communications
emailCommunicationSchema.statics.canContactLead = async function(
  leadId: string,
  productId: string
): Promise<{ canContact: boolean; reason?: string; lastContact?: Date }> {
  const existingCommunication = await this.findOne({ leadId, productId })
    .sort({ sentAt: -1 });
  
  if (existingCommunication) {
    return {
      canContact: false,
      reason: 'Lead has already been contacted for this product',
      lastContact: existingCommunication.sentAt
    };
  }
  
  return { canContact: true };
};

// Static method to get communication statistics
emailCommunicationSchema.statics.getCommunicationStats = function(
  productId?: string,
  marketerId?: string,
  dateFrom?: Date,
  dateTo?: Date
) {
  const matchStage: any = {};
  
  if (productId) matchStage.productId = productId;
  if (marketerId) matchStage.marketerId = marketerId;
  if (dateFrom || dateTo) {
    matchStage.sentAt = {};
    if (dateFrom) matchStage.sentAt.$gte = dateFrom;
    if (dateTo) matchStage.sentAt.$lte = dateTo;
  }
  
  return this.aggregate([
    { $match: matchStage },
    {
      $group: {
        _id: null,
        totalCommunications: { $sum: 1 },
        uniqueLeads: { $addToSet: '$leadId' },
        uniqueMarketers: { $addToSet: '$marketerId' },
        uniqueProducts: { $addToSet: '$productId' }
      }
    },
    {
      $project: {
        totalCommunications: 1,
        uniqueLeadsCount: { $size: '$uniqueLeads' },
        uniqueMarketersCount: { $size: '$uniqueMarketers' },
        uniqueProductsCount: { $size: '$uniqueProducts' }
      }
    }
  ]).then(results => results[0] || {
    totalCommunications: 0,
    uniqueLeadsCount: 0,
    uniqueMarketersCount: 0,
    uniqueProductsCount: 0
  });
};

// Static method to get communication timeline
emailCommunicationSchema.statics.getCommunicationTimeline = function(
  productId?: string,
  marketerId?: string,
  days: number = 30
) {
  const matchStage: any = {
    sentAt: { $gte: new Date(Date.now() - days * 24 * 60 * 60 * 1000) }
  };
  
  if (productId) matchStage.productId = productId;
  if (marketerId) matchStage.marketerId = marketerId;
  
  return this.aggregate([
    { $match: matchStage },
    {
      $group: {
        _id: {
          year: { $year: '$sentAt' },
          month: { $month: '$sentAt' },
          day: { $dayOfMonth: '$sentAt' }
        },
        count: { $sum: 1 },
        uniqueLeads: { $addToSet: '$leadId' }
      }
    },
    {
      $project: {
        date: {
          $dateFromParts: {
            year: '$_id.year',
            month: '$_id.month',
            day: '$_id.day'
          }
        },
        count: 1,
        uniqueLeadsCount: { $size: '$uniqueLeads' }
      }
    },
    { $sort: { date: 1 } }
  ]);
};

// Static method to get top performing marketers by communications
emailCommunicationSchema.statics.getTopMarketers = function(
  productId?: string,
  limit: number = 10,
  dateFrom?: Date,
  dateTo?: Date
) {
  const matchStage: any = {};
  
  if (productId) matchStage.productId = productId;
  if (dateFrom || dateTo) {
    matchStage.sentAt = {};
    if (dateFrom) matchStage.sentAt.$gte = dateFrom;
    if (dateTo) matchStage.sentAt.$lte = dateTo;
  }
  
  return this.aggregate([
    { $match: matchStage },
    {
      $group: {
        _id: '$marketerId',
        totalCommunications: { $sum: 1 },
        uniqueLeads: { $addToSet: '$leadId' },
        uniqueProducts: { $addToSet: '$productId' },
        firstCommunication: { $min: '$sentAt' },
        lastCommunication: { $max: '$sentAt' }
      }
    },
    {
      $lookup: {
        from: 'users',
        localField: '_id',
        foreignField: '_id',
        as: 'marketer'
      }
    },
    { $unwind: '$marketer' },
    {
      $project: {
        marketerId: '$_id',
        marketerName: { $concat: ['$marketer.firstName', ' ', '$marketer.lastName'] },
        marketerEmail: '$marketer.email',
        totalCommunications: 1,
        uniqueLeadsCount: { $size: '$uniqueLeads' },
        uniqueProductsCount: { $size: '$uniqueProducts' },
        firstCommunication: 1,
        lastCommunication: 1
      }
    },
    { $sort: { totalCommunications: -1 } },
    { $limit: limit }
  ]);
};

export const EmailCommunication = mongoose.model<IEmailCommunication, IEmailCommunicationModel>('EmailCommunication', emailCommunicationSchema);