import { z } from 'zod';

const password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(72, 'Password must be at most 72 characters')
  .regex(/[A-Za-z]/, 'Password must contain a letter')
  .regex(/[0-9]/, 'Password must contain a number');

const oneTimeCode = z
  .string()
  .trim()
  .min(6, 'Enter the 6-digit code from your authenticator app')
  .max(24, 'That code is too long');

export const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address'),
  fullName: z.string().trim().min(2, 'Name is too short').max(120),
  password,
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1, 'Password is required'),
});

export const verifyEmailSchema = z.object({ token: z.string().min(10) });

export const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(10),
  password,
});

export const changePasswordSchema = z.object({
  // Optional only for accounts created through an identity provider, which have no password yet.
  currentPassword: z.string().optional(),
  newPassword: password,
});

export const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  avatarUrl: z.string().url().max(2000).nullable().optional(),
});

export const twoFactorVerifySchema = z.object({
  challengeToken: z.string().min(20, 'The verification ticket is missing'),
  code: oneTimeCode,
});

export const twoFactorEnableSchema = z.object({ code: oneTimeCode });

export const twoFactorDisableSchema = z.object({
  code: oneTimeCode,
  password: z.string().optional(),
});

export const twoFactorRecoverySchema = z.object({
  code: oneTimeCode,
  password: z.string().optional(),
});

export const oauthStartSchema = z.object({
  redirect: z
    .string()
    .max(500)
    .refine((value) => value.startsWith('/') && !value.startsWith('//'), 'Redirect must be an internal path')
    .optional(),
});

export const roleSchema = z.enum(['USER', 'RESEARCHER', 'ADMIN', 'SUPER_ADMIN']);

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
