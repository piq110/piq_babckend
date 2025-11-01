import mongoose, { Document, Schema, Model } from 'mongoose';

export interface ILeadContact extends Document {
  _id: string;
  email: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  company?: string;
  productId: string;
  uploadedBy: string; // Admin user ID
  uploadedAt: Date;
  isActive: boolean;
  metadata: Record<string, any>;
  createdAt: Date;
  updatedAt: Date;

  // Methods
  deactivate(): Promise<ILeadContact>;
  activate(): Promise<ILeadContact>;
  updateMetadata(newMetadata: Record<string, any>): Promise<ILeadContact>;
}

export interface ILeadContactModel extends Model<ILeadContact> {
  getLeadsForProduct(productId: string, isActive?: boolean, limit?: number, skip?: number): Promise<ILeadContact[]>;
  getAvailableLeads(productId: string, excludeEmailsSentForProduct?: string[]): Promise<ILeadContact[]>;
  bulkUploadLeads(leads: any[], productId: string, uploadedBy: string): Promise<{ inserted: number; duplicates: number; total: number; errors?: any[] }>;
  getLeadStats(productId: string): Promise<{ total: number; active: number; inactive: number }>;
  getLeadStatsByAdmin(adminId: string): Promise<any[]>;
  searchLeads(searchTerm: string, productId?: string, isActive?: boolean): Promise<ILeadContact[]>;
}

const leadContactSchema = new Schema<ILeadContact>({
  email: {
    type: String,
    required: [true, 'Email is required'],
    lowercase: true,
    trim: true,
    match: [/^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/, 'Please enter a valid email'],
    index: true
  },
  firstName: {
    type: String,
    trim: true,
    maxlength: [100, 'First name cannot exceed 100 characters']
  },
  lastName: {
    type: String,
    trim: true,
    maxlength: [100, 'Last name cannot exceed 100 characters']
  },
  phone: {
    type: String,
    trim: true,
    maxlength: [20, 'Phone number cannot exceed 20 characters']
  },
  company: {
    type: String,
    trim: true,
    maxlength: [200, 'Company name cannot exceed 200 characters']
  },
  productId: {
    type: String,
    ref: 'Product',
    required: [true, 'Product ID is required'],
    index: true
  },
  uploadedBy: {
    type: String,
    ref: 'User',
    required: [true, 'Uploaded by admin ID is required'],
    index: true
  },
  uploadedAt: {
    type: Date,
    default: Date.now,
    required: true
  },
  isActive: {
    type: Boolean,
    default: true,
    index: true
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

// Compound indexes for performance and uniqueness
leadContactSchema.index({ email: 1, productId: 1 }, { unique: true }); // Unique email per product
leadContactSchema.index({ productId: 1, isActive: 1 });
leadContactSchema.index({ uploadedBy: 1, uploadedAt: -1 });
leadContactSchema.index({ isActive: 1, uploadedAt: -1 });

// Method to deactivate a lead
leadContactSchema.methods.deactivate = async function(this: ILeadContact): Promise<ILeadContact> {
  this.isActive = false;
  await this.save();
  return this;
};

// Method to activate a lead
leadContactSchema.methods.activate = async function(this: ILeadContact): Promise<ILeadContact> {
  this.isActive = true;
  await this.save();
  return this;
};

// Method to update metadata
leadContactSchema.methods.updateMetadata = async function(this: ILeadContact, newMetadata: Record<string, any>): Promise<ILeadContact> {
  this.metadata = { ...this.metadata, ...newMetadata };
  await this.save();
  return this;
};

// Static method to get leads for a product
leadContactSchema.statics.getLeadsForProduct = function(
  productId: string, 
  isActive: boolean = true,
  limit?: number,
  skip?: number
) {
  const query = this.find({ productId, isActive });
  
  if (skip) query.skip(skip);
  if (limit) query.limit(limit);
  
  return query
    .sort({ uploadedAt: -1 })
    .populate('productId', 'name category')
    .populate('uploadedBy', 'firstName lastName email')
    .exec();
};

// Static method to get available leads (not assigned or assignment expired)
leadContactSchema.statics.getAvailableLeads = async function(
  productId: string,
  excludeEmailsSentForProduct: string[] = []
) {
  const query: any = {
    productId,
    isActive: true
  };
  
  // Exclude leads that have been emailed for this product
  if (excludeEmailsSentForProduct.length > 0) {
    query.email = { $nin: excludeEmailsSentForProduct };
  }
  
  return this.find(query)
    .sort({ uploadedAt: 1 }) // FIFO - first uploaded, first assigned
    .populate('productId', 'name category')
    .exec();
};

// Static method to bulk upload leads
leadContactSchema.statics.bulkUploadLeads = async function(
  leads: Array<{
    email: string;
    firstName?: string;
    lastName?: string;
    phone?: string;
    company?: string;
    metadata?: Record<string, any>;
  }>,
  productId: string,
  uploadedBy: string
) {
  const leadDocuments = leads.map(lead => ({
    ...lead,
    productId,
    uploadedBy,
    uploadedAt: new Date(),
    isActive: true
  }));
  
  try {
    // Use insertMany with ordered: false to continue on duplicate key errors
    const result = await this.insertMany(leadDocuments, { 
      ordered: false,
      rawResult: true 
    });
    
    return {
      inserted: result.insertedCount,
      duplicates: leads.length - result.insertedCount,
      total: leads.length
    };
  } catch (error: any) {
    // Handle bulk write errors (duplicates)
    if (error.code === 11000 || error.name === 'BulkWriteError') {
      const inserted = error.result?.insertedCount || 0;
      return {
        inserted,
        duplicates: leads.length - inserted,
        total: leads.length,
        errors: error.writeErrors || []
      };
    }
    throw error;
  }
};

// Static method to get lead statistics for a product
leadContactSchema.statics.getLeadStats = function(productId: string) {
  return this.aggregate([
    { $match: { productId } },
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        active: { $sum: { $cond: ['$isActive', 1, 0] } },
        inactive: { $sum: { $cond: ['$isActive', 0, 1] } }
      }
    }
  ]).then(results => results[0] || { total: 0, active: 0, inactive: 0 });
};

// Static method to get lead statistics by admin
leadContactSchema.statics.getLeadStatsByAdmin = function(adminId: string) {
  return this.aggregate([
    { $match: { uploadedBy: adminId } },
    {
      $group: {
        _id: '$productId',
        total: { $sum: 1 },
        active: { $sum: { $cond: ['$isActive', 1, 0] } },
        inactive: { $sum: { $cond: ['$isActive', 0, 1] } }
      }
    },
    {
      $addFields: {
        productObjectId: { $toObjectId: '$_id' }
      }
    },
    {
      $lookup: {
        from: 'products',
        localField: 'productObjectId',
        foreignField: '_id',
        as: 'product'
      }
    },
    {
      $unwind: '$product'
    },
    {
      $project: {
        productId: '$_id',
        productName: '$product.name',
        total: 1,
        active: 1,
        inactive: 1
      }
    }
  ]);
};

// Static method to search leads
leadContactSchema.statics.searchLeads = function(
  searchTerm: string,
  productId?: string,
  isActive?: boolean
) {
  const query: any = {
    $or: [
      { email: { $regex: searchTerm, $options: 'i' } },
      { firstName: { $regex: searchTerm, $options: 'i' } },
      { lastName: { $regex: searchTerm, $options: 'i' } },
      { company: { $regex: searchTerm, $options: 'i' } }
    ]
  };
  
  if (productId) {
    query.productId = productId;
  }
  
  if (isActive !== undefined) {
    query.isActive = isActive;
  }
  
  return this.find(query)
    .sort({ uploadedAt: -1 })
    .populate('productId', 'name category')
    .populate('uploadedBy', 'firstName lastName email')
    .exec();
};

export const LeadContact = mongoose.model<ILeadContact, ILeadContactModel>('LeadContact', leadContactSchema);