import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../config/env';
import { logger } from '../config/logger';

let transporter: Transporter | null = null;

function getTransporter(): Transporter | null {
  if (!env.SMTP_HOST) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    });
  }
  return transporter;
}

interface MailOptions {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export async function sendMail(options: MailOptions): Promise<{ delivered: boolean }> {
  const tx = getTransporter();
  if (!tx) {
    logger.info({ to: options.to, subject: options.subject }, 'SMTP not configured; email logged only');
    if (!env.isProd) logger.debug({ body: options.text }, 'Email body (development only)');
    return { delivered: false };
  }
  await tx.sendMail({ from: env.MAIL_FROM, ...options });
  return { delivered: true };
}

export function appLink(path: string): string {
  return `${env.FRONTEND_URL.replace(/\/$/, '')}${path}`;
}

export async function sendVerificationEmail(to: string, token: string): Promise<{ delivered: boolean }> {
  const link = appLink(`/auth/verify-email?token=${encodeURIComponent(token)}`);
  return sendMail({
    to,
    subject: 'Verify your Legal Research Assistant email',
    text: `Confirm your email address by opening: ${link}\n\nThis link expires in 24 hours.`,
    html: `<p>Confirm your email address for Legal Research Assistant.</p><p><a href="${link}">Verify email</a></p><p>This link expires in 24 hours.</p>`,
  });
}

export async function sendPasswordResetEmail(to: string, token: string): Promise<{ delivered: boolean }> {
  const link = appLink(`/auth/reset-password?token=${encodeURIComponent(token)}`);
  return sendMail({
    to,
    subject: 'Reset your Legal Research Assistant password',
    text: `Reset your password by opening: ${link}\n\nThis link expires in 1 hour. If you did not request it, ignore this email.`,
    html: `<p>Reset your Legal Research Assistant password.</p><p><a href="${link}">Choose a new password</a></p><p>This link expires in 1 hour.</p>`,
  });
}

export async function sendProjectInviteEmail(input: {
  to: string;
  projectName: string;
  inviterName: string;
  role: string;
  token: string;
}): Promise<{ delivered: boolean }> {
  const link = appLink(`/share/invite/${encodeURIComponent(input.token)}`);
  const roleLabel = input.role.charAt(0) + input.role.slice(1).toLowerCase();
  const safeProject = input.projectName.replace(/[<>&"]/g, '');
  const safeInviter = input.inviterName.replace(/[<>&"]/g, '');
  return sendMail({
    to: input.to,
    subject: `${safeInviter} invited you to "${safeProject}" on Case Compass`,
    text: `${input.inviterName} shared the research project "${input.projectName}" with you (${roleLabel} access).\n\nOpen the invitation: ${link}\n\nThis invitation expires in 7 days.`,
    html: `<p><strong>${safeInviter}</strong> shared the Case Compass research project <strong>${safeProject}</strong> with you (${roleLabel} access).</p><p><a href="${link}">Open shared project invitation</a></p><p>This invitation expires in 7 days.</p>`,
  });
}
