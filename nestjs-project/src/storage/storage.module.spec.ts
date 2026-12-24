import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import storageConfig from '../config/storage.config';
import { S3_INTERNAL_CLIENT, S3_PUBLIC_CLIENT } from './storage.constants';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';

describe('StorageModule', () => {
  it('should compile and resolve both S3 clients and the service', async () => {
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        StorageModule,
      ],
    }).compile();

    expect(module.get(S3_INTERNAL_CLIENT)).toBeDefined();
    expect(module.get(S3_PUBLIC_CLIENT)).toBeDefined();
    expect(module.get(StorageService)).toBeInstanceOf(StorageService);

    await module.close();
  });
});
