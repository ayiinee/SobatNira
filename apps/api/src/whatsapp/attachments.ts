import { GoneException, Injectable, NotFoundException } from '@nestjs/common';
import sharp from 'sharp';
import { asFactoryUser } from '../auth/factory-principal';
import { Database } from '../documents/database';
import { MediaStorage } from '../documents/media';
import { executionEventId } from '../observability/execution-ledger';
import { reportMime } from '../production/report-formats';
import { ReportExports } from '../production/report-exports';
import { Attachment } from './answers';
import { chartPng } from './chart';
import { Link, WhatsAppLinks } from './links';

type Photo = { object_key: string; mime_type: string; size_bytes: number; sha256: string };
export type File = { bytes: Buffer; type: string; name: string };

const LARGEST = 10 * 1024 * 1024;
const WAIT_MINUTES = 15;
const IN_APP = 'Unduh berkasnya di aplikasi, menu Laporan.';
export const reportsEnabled = () => process.env.REPORT_EXPORT_ENABLED === 'true';

/** Pictures and files of outgoing messages. They are made when the bridge asks, with the access of that moment. */
@Injectable()
export class Attachments {
  constructor(private readonly db: Database, private readonly links: WhatsAppLinks, private readonly media: MediaStorage, private readonly reports: ReportExports) {}

  private asMember<T>(link: Link, work: () => Promise<T>) { return asFactoryUser(link.userId, link.factoryId, work); }

  /** The current photo of a note in this factory. */
  async photo(link: Link, documentId: string): Promise<Photo | undefined> {
    return (await this.asMember(link, () => this.db.query<Photo>(`SELECT m.object_key,m.mime_type,m.size_bytes,m.sha256
      FROM source_documents d JOIN document_revisions r ON r.id=d.current_revision_id JOIN document_submissions s ON s.id=r.submission_id
      JOIN media_assets m ON m.id=s.media_asset_id AND m.factory_id=d.factory_id WHERE d.id=$1 AND d.factory_id=$2`, [documentId, link.factoryId]))).rows[0];
  }

  /** One message makes one export, however often it is delivered. */
  async request(link: Link, messageId: string, period: { from: string; before: string }) {
    return (await this.asMember(link, () => this.reports.request(link, executionEventId('whatsapp-roles-report', [link.phone, messageId]),
      { from: period.from, before: period.before }))).id;
  }

  /** Whether a queued report can go out now, must wait, or needs another text. */
  async settle(linkId: string, attachment: Attachment, age: number, attempts: number): Promise<'READY' | 'WAIT' | { text: string }> {
    if (attachment.kind !== 'report') return 'READY';
    const link = await this.links.active(linkId);
    if (!link || link.role !== 'owner' || !reportsEnabled()) return { text: `Laporan ini tidak dapat dikirim lewat WhatsApp. ${IN_APP}` };
    const { status } = await this.asMember(link, () => this.reports.status(link, attachment.reportId));
    if (status === 'FAILED') return { text: 'Laporan belum berhasil dibuat. Coba minta lagi dengan periode yang lebih pendek.' };
    if (status === 'QUEUED' || status === 'PROCESSING') return age < WAIT_MINUTES * 60_000 ? 'WAIT' : { text: `Laporan masih disiapkan. ${IN_APP}` };
    try {
      const bytes = await this.asMember(link, () => this.reports.download(link, attachment.reportId, attachment.format));
      return bytes.length > LARGEST ? { text: `Laporan sudah siap, tetapi terlalu besar untuk WhatsApp. ${IN_APP}` } : 'READY';
    } catch (error) {
      if (error instanceof GoneException || attempts >= 3) return { text: `Laporan belum dapat dikirim. ${IN_APP}` };
      throw error;
    }
  }

  async read(id: string, claim: string): Promise<File> {
    const { rows: [row] } = await this.db.query<{ link_id: string; attachment: Attachment }>(`SELECT link_id,attachment FROM sobatnira.whatsapp_messages
      WHERE id=$1 AND claim_token=$2 AND status='SENDING' AND lease_until>clock_timestamp() AND attachment IS NOT NULL AND link_id IS NOT NULL`, [id, claim]);
    const link = row && await this.links.active(row.link_id);
    if (!link) throw new NotFoundException();
    const { attachment } = row;
    if (attachment.kind === 'chart') return { bytes: await chartPng(attachment.chart, attachment), type: 'image/png', name: 'grafik.png' };
    if (attachment.kind === 'photo') {
      const photo = await this.photo(link, attachment.documentId);
      if (!photo) throw new NotFoundException();
      // WhatsApp shows the pixels as they are, and the place where a photo was taken stays here.
      const bytes = await sharp(await this.media.verifiedRead(photo.object_key, photo)).autoOrient().resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 85 }).toBuffer();
      return { bytes, type: 'image/jpeg', name: 'nota.jpg' };
    }
    if (link.role !== 'owner') throw new NotFoundException();
    const report = await this.asMember(link, () => this.reports.status(link, attachment.reportId));
    const day = (at: string) => new Date(Date.parse(at) + 7 * 3_600_000).toISOString().slice(0, 10);
    return { bytes: await this.asMember(link, () => this.reports.download(link, attachment.reportId, attachment.format)), type: reportMime[attachment.format],
      name: `laporan-${day(report.from!)}-${day(new Date(Date.parse(report.before!) - 1).toISOString())}.${attachment.format}` };
  }
}
