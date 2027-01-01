/**
 * SMTP email provider on Nodemailer 11: the message we build is accepted and composed correctly,
 * the From header cannot be broken by FROM_NAME, and failures are reported (never thrown).
 */
import nodemailer from "nodemailer";
import { setEmailProvider, SmtpEmailProvider, senderFrom } from "../../src/services/providers/email.provider";
import { sendWelcomeEmailToUser } from "../../src/utils/email";

describe("SmtpEmailProvider (Nodemailer 11)", () => {
  it("builds a safe sender address object", () => {
    expect(senderFrom(undefined, undefined)).toEqual({ name: "Acadivo", address: "noreply@acadivo.com" });
    expect(senderFrom('City "School"\r\nBcc: evil@x.test <x>', " info@school.pk ")).toEqual({ name: "City School Bcc: evil@x.test x", address: "info@school.pk" });
    expect(senderFrom("   ", "a@b.pk").name).toBe("Acadivo");
  });

  it("composes the mail with sender, recipients, subject, text, html and attachments", async () => {
    const provider = new SmtpEmailProvider("smtp", { host: "localhost", port: 2525 }, senderFrom("Acadivo School", "noreply@acadivo.test"));
    // Swap the SMTP connection for Nodemailer's stream transport: same composer, no network.
    (provider as any).transporter = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix" });
    const result = await provider.send({
      to: ["parent@example.test", "second@example.test"],
      subject: "Fee reminder — فیس",
      text: "Please pay the fee.",
      html: "<p>Please pay the fee.</p>",
      attachments: [{ filename: "voucher.txt", content: "Voucher 123" }],
    });
    expect(result).toMatchObject({ success: true, provider: "smtp" });
    expect(result.messageId).toBeTruthy();
  });

  it("raw message has the expected headers", async () => {
    const transport = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix" });
    const info: any = await transport.sendMail({ from: senderFrom("Acadivo", "noreply@acadivo.test"), to: "parent@example.test", subject: "Hello", text: "Hi" });
    const raw = info.message.toString();
    expect(raw).toMatch(/^From: Acadivo <noreply@acadivo\.test>$/m);
    expect(raw).toMatch(/^To: parent@example\.test$/m);
    expect(raw).toMatch(/^Subject: Hello$/m);
  });

  it("reports a refused address or a failed connection instead of throwing", async () => {
    const provider = new SmtpEmailProvider("smtp", { host: "127.0.0.1", port: 1 }, senderFrom("Acadivo", "noreply@acadivo.test"));
    const bad = await provider.send({ to: "not an address", subject: "x", text: "x" });
    expect(bad.success).toBe(false);
    expect(bad.error).toBeTruthy();
    const down = await provider.send({ to: "parent@example.test", subject: "x", text: "x" });
    expect(down).toMatchObject({ success: false, provider: "smtp" });
  }, 20000);
});

it("the welcome email carries the login ID (L1)", async () => {
  const send = jest.fn(async (_mail: { html?: string; text?: string }) => ({ success: true, provider: "test" }));
  setEmailProvider({ name: "test", send } as never);
  await sendWelcomeEmailToUser("p@example.test", "Sana Malik", "PRINCIPAL", "https://school.test/login", "PRN-LHR002-0001");
  setEmailProvider(null);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0].html).toContain("PRN-LHR002-0001");
  expect(send.mock.calls[0][0].text).toContain("Your login ID: PRN-LHR002-0001");
});
