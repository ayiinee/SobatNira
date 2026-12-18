import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, link, unlink, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { BACKEND_CONFIG, BackendConfig } from '../config/backend.config';
import { s3Send } from '../connections/s3-client';
import { IMAGE_TRANSFORM_VERSION, ImageVariant, renderImageVariant } from './image-variant';
import { ImageWorkLimiter } from './image-work';
import { MAX_EVIDENCE_BYTES } from './evidence.types';

type Source = { sha256: string; bytes: number; mime: string };
type Result = { bytes: Buffer; mime: string; version: string; width?: number; height?: number; sha256?: string };
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const MAX_OBJECT = MAX_EVIDENCE_BYTES + 16384;

@Injectable()
export class ImageVariantCache implements OnModuleDestroy {
  private client?: S3Client;
  private sampler?: NodeJS.Timeout;
  private readonly logger = new Logger(ImageVariantCache.name);
  private readonly work = new ImageWorkLimiter(2, 4);
  private readonly flights = new Map<string, Promise<Result>>();
  private readonly counts = {hit:0,miss:0,error:0,coalesced:0};
  constructor(@Inject(BACKEND_CONFIG) private readonly config: BackendConfig) {}
  statistics() { return {...this.counts,filling:this.flights.size}; }

  // Call only after a fresh authorized reference lookup. Never cache source/original reads.
  async render(scope: string, source: Source, variant: ImageVariant, load: () => Promise<Buffer>): Promise<Result> {
    if (!this.config.imageVariantCache || variant === 'original') return renderImageVariant(load,source,variant);
    if (!this.sampler) {
      this.sampler=setInterval(()=>this.logger.debug({event:'image_variant_cache',...this.statistics()}),30000);
      this.sampler.unref();
    }
    const key = hash(JSON.stringify([scope,source.sha256,source.bytes,source.mime,variant,IMAGE_TRANSFORM_VERSION]));
    const pending = this.flights.get(key);
    if (pending) {this.counts.coalesced++;return pending;}
    if (this.flights.size >= 100) return renderImageVariant(load,source,variant);
    const request=this.fill(key,source,variant,load);
    this.flights.set(key,request);
    try {return await request;} finally {this.flights.delete(key);}
  }

  private async fill(key: string, source: Source, variant: ImageVariant, load: () => Promise<Buffer>): Promise<Result> {
    try {
      const raw=await this.work.run(()=>this.get(key));
      if (raw) {
        const length=raw.readUInt32BE(0);
        if (length>8192 || length<1 || length+4>=raw.length) throw new Error('Invalid envelope');
        const meta=JSON.parse(raw.subarray(4,4+length).toString('utf8'));
        const bytes=raw.subarray(4+length);
        if (meta.key!==key || meta.version!==IMAGE_TRANSFORM_VERSION || meta.mime!=='image/webp' ||
          bytes.length>MAX_EVIDENCE_BYTES || hash(bytes)!==meta.sha256) throw new Error('Invalid derivative');
        this.counts.hit++;
        return {bytes,mime:meta.mime,version:meta.version,sha256:meta.sha256,width:meta.width,height:meta.height};
      }
    } catch {this.counts.error++;}
    this.counts.miss++;
    const result=await renderImageVariant(load,source,variant);
    try {
      const metadata=Buffer.from(JSON.stringify({key,mime:result.mime,version:result.version,
        sha256:hash(result.bytes),width:result.width,height:result.height}));
      const prefix=Buffer.alloc(4);prefix.writeUInt32BE(metadata.length);
      await this.work.run(()=>this.put(key,Buffer.concat([prefix,metadata,result.bytes])));
    } catch {this.counts.error++;this.logger.debug({event:'image_variant_cache_write_failed'});}
    return result;
  }

  private storage() {
    const r2=this.config.r2;
    if (r2) {
      this.client ??= new S3Client({endpoint:r2.endpoint,region:r2.region,forcePathStyle:true,maxAttempts:1,
        credentials:{accessKeyId:r2.accessKeyId,secretAccessKey:r2.secretAccessKey},
        requestHandler:{connectionTimeout:this.config.timeoutMs,requestTimeout:this.config.timeoutMs}});
      return {client:this.client,bucket:r2.bucket};
    }
    if (this.config.environment==='production' || process.env.SOBATNIRA_MODE==='connected' || !process.env.DOCUMENT_MEDIA_DIR)
      throw new Error('Private derivative storage unavailable');
    return {directory:resolve(process.env.DOCUMENT_MEDIA_DIR,'derived-images','v1')};
  }

  private async get(key: string): Promise<Buffer | undefined> {
    const store=this.storage();
    try {
      if (store.directory) {
        const path=resolve(store.directory,key+'.bin');
        if ((await stat(path)).size>MAX_OBJECT) throw new Error('Oversized derivative');
        const bytes=await readFile(path);
        if (bytes.length>MAX_OBJECT) throw new Error('Oversized derivative');
        return bytes;
      }
      const object=await s3Send<any>(store.client!,new GetObjectCommand({Bucket:store.bucket,Key:`derived-images/v1/${key}.bin`}),
        {abortSignal:AbortSignal.timeout(this.config.timeoutMs)});
      if (!object.Body || !Number.isSafeInteger(object.ContentLength) || object.ContentLength>MAX_OBJECT) {
        object.Body?.destroy();throw new Error('Invalid derivative length');
      }
      const deadline=setTimeout(()=>object.Body.destroy(new Error('Derivative read timeout')),this.config.timeoutMs);
      deadline.unref();
      try {
        const chunks:Buffer[]=[];let size=0;
        for await (const chunk of object.Body) {const bytes=Buffer.from(chunk);size+=bytes.length;
          if(size>MAX_OBJECT || size>object.ContentLength) throw new Error('Oversized derivative');chunks.push(bytes);}
        if(size!==object.ContentLength) throw new Error('Truncated derivative');
        return Buffer.concat(chunks);
      } finally {clearTimeout(deadline);object.Body.destroy();}
    } catch(error) {
      const e=error as any;
      if(e.code==='ENOENT' || e.$metadata?.httpStatusCode===404) return undefined;
      throw error;
    }
  }

  private async put(key: string, bytes: Buffer) {
    const store=this.storage();
    if (store.directory) {
      await mkdir(store.directory,{recursive:true,mode:0o700});
      const temporary=resolve(store.directory,randomUUID()+'.tmp');
      try {await writeFile(temporary,bytes,{flag:'wx',mode:0o600});
        try {await link(temporary,resolve(store.directory,key+'.bin'));}
        catch(error) {if((error as any).code!=='EEXIST') throw error;}
      } finally {await unlink(temporary).catch(()=>{});}
      return;
    }
    try {await s3Send(store.client!,new PutObjectCommand({Bucket:store.bucket,Key:`derived-images/v1/${key}.bin`,
      Body:bytes,ContentType:'application/octet-stream',CacheControl:'private, no-store',IfNoneMatch:'*'}),
      {abortSignal:AbortSignal.timeout(this.config.timeoutMs)});}
    catch(error) {if((error as any).$metadata?.httpStatusCode!==412) throw error;}
  }
  onModuleDestroy() {clearInterval(this.sampler);this.client?.destroy();}
}
