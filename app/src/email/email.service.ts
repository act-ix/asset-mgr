import { Injectable } from '@nestjs/common';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { logger } from '../common/logging/logger';
import { ConfigService } from '../config/config.service';

/**
 * SES delivery seam (P6-02, FR-143, DEC-03). Thin by design: digest
 * composition is pure (`digest.ts`), recipient selection and stamping live
 * in the job — this class only talks to SES, so tests stub exactly one
 * method. When no sender is configured (local dev), sends are skipped with
 * a log instead of failing the job.
 */
@Injectable()
export class EmailService {
  private readonly client: SESv2Client;

  constructor(private readonly config: ConfigService) {
    this.client = new SESv2Client({ region: this.config.awsRegion });
  }

  /** True when a sender identity is configured (AWS envs). */
  get enabled(): boolean {
    return this.config.notifyFromEmail !== null;
  }

  async send(to: string, subject: string, textBody: string): Promise<void> {
    const from = this.config.notifyFromEmail;
    if (from === null) {
      logger.info({ event: 'email_skipped_unconfigured' }, 'NOTIFY_FROM_EMAIL unset; not sending');
      return;
    }
    await this.client.send(
      new SendEmailCommand({
        FromEmailAddress: from,
        Destination: { ToAddresses: [to] },
        Content: {
          Simple: {
            Subject: { Data: subject, Charset: 'UTF-8' },
            Body: { Text: { Data: textBody, Charset: 'UTF-8' } },
          },
        },
      }),
    );
  }
}
