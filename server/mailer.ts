import nodemailer from 'nodemailer';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isEmailProviderConfigured(): boolean {
  const hasResend = Boolean(process.env.RESEND_API_KEY?.trim());
  const hasSmtp = Boolean(
    process.env.SMTP_HOST?.trim() &&
      process.env.SMTP_USER?.trim() &&
      process.env.SMTP_PASS?.trim()
  );
  return hasResend || hasSmtp;
}

export async function sendVerificationEmail(params: {
  to: string;
  fullName: string;
  roleLabel: string;
  code: string;
  expiresMinutes: number;
  purpose?: 'email_verify' | 'password_reset';
}): Promise<{ deliveryMode: 'email' | 'preview'; previewCode?: string }> {
  const safeName = escapeHtml(params.fullName);
  const safeRole = escapeHtml(params.roleLabel);
  const safeCode = escapeHtml(params.code);
  const isReset = params.purpose === 'password_reset';

  const subject = isReset
    ? `Masud Homeo Chamber — Password Reset Code (${params.code})`
    : `Masud Homeo Chamber — Email Verification Code (${params.code})`;
  const textBody = [
    `Hello ${params.fullName},`,
    '',
    isReset
      ? `Use the code below to reset your password for ${params.roleLabel} access at Masud Homeo Chamber:`
      : `Your verification code for ${params.roleLabel} access at Masud Homeo Chamber is:`,
    '',
    `    ${params.code}`,
    '',
    `This code expires in ${params.expiresMinutes} minutes. Do not share this code with anyone.`,
  ].join('\n');

  const htmlBody = `
    <div style="font-family:Inter,Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;background:#ffffff;color:#0f172a;">
      <h2 style="margin:0 0 8px 0;font-size:18px;color:#0f766e;">Masud Homeo Chamber</h2>
      <p style="margin:0 0 16px 0;font-size:14px;color:#475569;">Hello ${safeName},</p>
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.5;color:#334155;">
        ${
          isReset
            ? `Enter the security code below to reset the password for your <strong>${safeRole}</strong> account:`
            : `Enter the verification code below to verify your email address for <strong>${safeRole}</strong> access:`
        }
      </p>
      <div style="margin:18px 0;padding:14px 20px;border-radius:10px;background:#f0fdfa;border:1px solid #99f6e4;text-align:center;font-size:28px;font-weight:700;letter-spacing:6px;color:#0f766e;font-family:monospace;">
        ${safeCode}
      </div>
      <p style="margin:0;font-size:12px;color:#64748b;">
        This code expires in ${params.expiresMinutes} minutes. If you did not request this, you can safely ignore this email.
      </p>
    </div>
  `;

  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  const mailFrom = process.env.MAIL_FROM?.trim();

  if (resendApiKey) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: mailFrom || 'Masud Homeo Chamber <onboarding@resend.dev>',
        to: [params.to],
        subject,
        text: textBody,
        html: htmlBody,
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      throw new Error('Failed to send verification email via Resend.');
    }
    return { deliveryMode: 'email' };
  }

  const smtpHost = process.env.SMTP_HOST?.trim();
  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.trim();
  if (smtpHost && smtpUser && smtpPass) {
    const port = Number(process.env.SMTP_PORT) || 587;
    const secure = process.env.SMTP_SECURE === 'true' || port === 465;
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port,
      secure,
      auth: { user: smtpUser, pass: smtpPass },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
    });
    await transporter.sendMail({
      from: mailFrom || smtpUser,
      to: params.to,
      subject,
      text: textBody,
      html: htmlBody,
    });
    return { deliveryMode: 'email' };
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'Email verification service is not configured. Configure RESEND_API_KEY or SMTP credentials in environment variables.'
    );
  }

  // Preview/development fallback when no SMTP/Resend keys are configured yet
  return {
    deliveryMode: 'preview',
    previewCode: params.code,
  };
}
