import nodemailer from 'nodemailer';

function getResendConfig(): { apiKey: string; from: string } | null {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.MAIL_FROM?.trim();
  if (apiKey && from) {
    return { apiKey, from };
  }
  return null;
}

function getSmtpConfig(): {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
} | null {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  if (!host || !user || !pass) return null;
  const port = Number(process.env.SMTP_PORT) || 587;
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;
  const from = process.env.MAIL_FROM?.trim() || user;
  return { host, port, secure, user, pass, from };
}

export function isEmailDeliveryConfigured(): boolean {
  return Boolean(getResendConfig() || getSmtpConfig());
}

export async function sendPasswordResetEmail(
  to: string,
  fullName: string,
  code: string
): Promise<boolean> {
  const safeName = fullName.replace(/[<>&"']/g, '');
  const subject = 'Masud Homeo Chamber — Password Reset Code';
  const text = `Hello ${safeName},\n\nYour 6-digit password reset code is: ${code}\n\nThis code expires in 10 minutes. If you did not request a password reset, please ignore this email.\n`;
  const html = `
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
      <h2 style="margin:0 0 8px;color:#0f172a;font-size:18px;">Masud Homeo Chamber</h2>
      <p style="margin:0 0 16px;color:#475569;font-size:14px;">Hello ${safeName}, use this 6-digit code to reset your password:</p>
      <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:16px;text-align:center;font-size:28px;font-weight:700;letter-spacing:6px;color:#0f766e;font-family:monospace;">
        ${code}
      </div>
      <p style="margin:16px 0 0;color:#64748b;font-size:12px;">This code expires in 10 minutes.</p>
    </div>
  `;

  const resend = getResendConfig();
  if (resend) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resend.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: resend.from,
        to: [to],
        subject,
        text,
        html,
      }),
    });
    return res.ok;
  }

  const smtp = getSmtpConfig();
  if (smtp) {
    const transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: {
        user: smtp.user,
        pass: smtp.pass,
      },
    });
    await transporter.sendMail({
      from: smtp.from,
      to,
      subject,
      text,
      html,
    });
    return true;
  }

  return false;
}
