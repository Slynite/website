import { NextRequest, NextResponse } from 'next/server'
import { getClientKey, isRateLimited, parseContactForm, renderTemplate } from '../../../../lib/contactForm'
const fs = require('fs');
const { promisify } = require('util');
const readFile = promisify(fs.readFile);
const path = require('path');

const mailer = require("nodemailer");
// Use process.cwd() to get project root, works reliably in both dev and production
const template_path = path.join(process.cwd(), 'public/mail-templates/');
 
export async function POST(request: NextRequest) {
    try {
        const body: any = await request.json();

        // Extract request metadata for logging and email
        const ipAddress = request.headers.get('x-forwarded-for')?.split(',')[0] ||
                         request.headers.get('x-real-ip') ||
                         'unknown';
        const userAgent = request.headers.get('user-agent') || 'unknown';
        const submissionTimestamp = new Date().toISOString();

        if (!body || !body.email || !body.subject || !body.message) {
            return NextResponse.json({ status: "error", message: "formdata missing" })
        }

        // Bot protection: Honeypot field check
        if (body.honeypot && String(body.honeypot).trim() !== '') {
            console.log(`Bot detected: honeypot field filled | IP: ${ipAddress} | User-Agent: ${userAgent} | Time: ${submissionTimestamp}`);
            return NextResponse.json({ status: "error", message: "invalid submission" })
        }

        // Bot protection: Time-based validation (minimum 3 seconds)
        // The form always sends formLoadTime, so a missing or invalid value counts as a bot too.
        const timeDiff = typeof body.formLoadTime === 'number' && body.formLoadTime > 0
            ? (Date.now() - body.formLoadTime) / 1000 // Convert to seconds
            : 0;

        if (timeDiff < 3) {
            console.log(`Bot detected: form submitted too quickly (${timeDiff.toFixed(2)}s) | IP: ${ipAddress} | User-Agent: ${userAgent} | Time: ${submissionTimestamp}`);
            return NextResponse.json({ status: "error", message: "invalid submission" })
        }

        const formData = parseContactForm(body);
        if (!formData) {
            return NextResponse.json({ status: "error", message: "invalid submission" })
        }

        if (isRateLimited(getClientKey(request.headers))) {
            console.log(`Rate limit reached | IP: ${ipAddress} | User-Agent: ${userAgent} | Time: ${submissionTimestamp}`);
            return NextResponse.json({ status: "error", message: "too many requests, please try again later" }, { status: 429 })
        }

        const smtpHost = process.env.MAIL_SMTP_HOST
        const smtpPort = process.env.MAIL_SMTP_PORT
        const smtpUser = process.env.MAIL_ADRESS
        const smtpPassword =  process.env.MAIL_PASSWORD

        if (smtpHost == undefined || smtpPort == undefined || smtpUser == undefined || smtpPassword == undefined) {
            const missing = Object.entries({
                MAIL_SMTP_HOST: smtpHost,
                MAIL_SMTP_PORT: smtpPort,
                MAIL_ADRESS: smtpUser,
                MAIL_PASSWORD: smtpPassword,
            }).filter(([, value]) => value == undefined).map(([name]) => name);
            throw Error("SMTP configuration not properly set. Missing: " + missing.join(", "))
        }
    
        const clientMail = await rewriteMailContent({ file: template_path + "contact-form-user", email: formData.email, subject: formData.subject, message: formData.message });
        const teamMail = await rewriteMailContent({
            file: template_path + "contact-form-team",
            email: formData.email,
            subject: formData.subject,
            message: formData.message,
            ipAddress,
            userAgent,
            timestamp: submissionTimestamp
        });

        //create reuseable transporter for SMTP transporter
        const transporter = mailer.createTransport({
            host: process.env.MAIL_SMTP_HOST,
            port: process.env.MAIL_SMTP_PORT,
            secure: true, // true for 465, false for other ports
            auth: {
                user: process.env.MAIL_ADRESS,
                pass: process.env.MAIL_PASSWORD,
            },
        });
    
        const sendMailToSlynite = await transporter.sendMail({
            from: process.env.MAIL_NAME + '<' + process.env.MAIL_ADRESS +'>',
            to: "hello@slynite.com",
            subject: "A new message from Slynite.com contact form",
            html: teamMail
        });
    
        if (sendMailToSlynite.messageId != null && sendMailToSlynite.messageId != undefined) {
            try {
                await transporter.sendMail({
                    from: process.env.MAIL_NAME + '<' + process.env.MAIL_ADRESS +'>',
                    to: formData.email,
                    subject: "We received your message",
                    html: clientMail
                });
            } catch(e) {
                return NextResponse.json({ status: "warning", message: "mail to " + formData.email + " failed." })
            }
            return NextResponse.json({ status: "success", message: "complete" })
        } else {
            return NextResponse.json({ status: "error", message: "error while sending mail" })
        }
    } catch (e) {

        console.error("Something went wrong by sending an email. Error " + e)
        return NextResponse.json({ status: "error", message: "error while sending mail" })
    }
    
}

async function rewriteMailContent({ file, email, subject, message, ipAddress, userAgent, timestamp }: {
    file: string,
    email: string,
    subject: string,
    message: string,
    ipAddress?: string,
    userAgent?: string,
    timestamp?: string
}): Promise<any> {
    const content: string = await readFile(file + ".html", 'utf8');

    return renderTemplate(content, {
        "EMAIL-ADRESS": email,
        "SUBJECT": subject,
        "MESSAGE": message,
        // Optional metadata fields (for team email)
        "IP-ADDRESS": ipAddress,
        "USER-AGENT": userAgent,
        "TIMESTAMP": timestamp,
    });
};