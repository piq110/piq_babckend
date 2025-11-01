# Super Admin Setup Guide

## Overview

The super admin authentication system provides unrestricted access to all administrative functions using environment-based credentials. This bypasses normal user registration, authentication, and authorization restrictions.

## Configuration

### Environment Variables

Add the following to your `.env` file:

```bash
# Super Admin Configuration
SUPER_ADMIN_EMAIL=superadmin@partneriq.online
SUPER_ADMIN_PASSWORD=SuperAdmin123!@#
```

### Password Security

**Development**: The password can be stored as plain text in the environment variable.

**Production**: The password should be pre-hashed using bcrypt. Use the provided script:

```bash
npx ts-node src/scripts/hashSuperAdminPassword.ts "YourSecurePassword"
```

Then set the hashed password as `SUPER_ADMIN_PASSWORD` in your production environment.

## Authentication Endpoints

### Super Admin Login

**Endpoint**: `POST /api/auth/super-admin-login`

**Body**:
```json
{
  "email": "superadmin@partneriq.online",
  "password": "SuperAdmin123!@#"
}
```

**Response**:
```json
{
  "success": true,
  "message": "Super admin login successful",
  "data": {
    "user": {
      "id": "...",
      "email": "superadmin@partneriq.online",
      "role": "admin",
      "status": "active",
      "isSuperAdmin": true
    },
    "tokens": {
      "accessToken": "...",
      "refreshToken": "..."
    }
  }
}
```

### Regular Login (also works for super admin)

**Endpoint**: `POST /api/auth/login`

The super admin can also use the regular login endpoint. The response will include `isSuperAdmin: true`.

## Super Admin Capabilities

### Bypass Features

- **Authentication**: Can authenticate using environment credentials without user registration
- **MFA Requirements**: Bypasses all MFA requirements
- **Status Checks**: Bypasses account status restrictions
- **Role Restrictions**: Has unrestricted access to all admin functions

### Exclusive Functions

#### Admin Account Management

1. **Create Admin Account**
   - `POST /api/admin/super-admin/admin-accounts`
   - Create new admin users

2. **List Admin Accounts**
   - `GET /api/admin/super-admin/admin-accounts`
   - View all admin accounts with super admin identification

3. **Update Admin Account**
   - `PUT /api/admin/super-admin/admin-accounts/:adminId`
   - Modify admin account details (cannot modify super admin account)

4. **Delete Admin Account**
   - `DELETE /api/admin/super-admin/admin-accounts/:adminId`
   - Remove admin accounts (cannot delete super admin account)

5. **Super Admin Statistics**
   - `GET /api/admin/super-admin/stats`
   - Comprehensive system statistics and recent activity

### Audit Logging

All super admin actions are logged with special identification:
- `isSuperAdmin: true` flag in audit details
- Special logging in application logs
- IP address and user agent tracking

## Security Considerations

1. **Environment Security**: Ensure environment variables are properly secured
2. **Password Hashing**: Always use hashed passwords in production
3. **Access Logging**: All super admin actions are comprehensively logged
4. **Network Security**: Restrict super admin access to trusted networks
5. **Regular Rotation**: Rotate super admin credentials regularly

## Usage Examples

### Creating an Admin Account

```bash
curl -X POST http://localhost:3004/api/admin/super-admin/admin-accounts \
  -H "Authorization: Bearer YOUR_SUPER_ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "email": "admin@example.com",
    "firstName": "John",
    "lastName": "Doe",
    "password": "SecurePassword123!"
  }'
```

### Viewing System Statistics

```bash
curl -X GET http://localhost:3004/api/admin/super-admin/stats \
  -H "Authorization: Bearer YOUR_SUPER_ADMIN_TOKEN"
```

## Troubleshooting

### Common Issues

1. **Invalid Credentials**: Ensure environment variables are set correctly
2. **Password Mismatch**: Check if password is hashed in production
3. **Access Denied**: Verify the user has super admin status
4. **Token Issues**: Use the super admin login endpoint for initial authentication

### Logs

Check application logs for super admin authentication attempts:
- Successful logins are logged with IP address
- Failed attempts are logged as warnings
- All actions are logged for audit purposes