import { Module } from '@nestjs/common';
import { ImageVariantCache } from './image-variant-cache';
@Module({providers:[ImageVariantCache],exports:[ImageVariantCache]})
export class ImageCacheModule {}
