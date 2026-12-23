import {
  IsIn,
  IsInt,
  IsString,
  Min,
  MinLength,
  MaxLength,
} from 'class-validator';
import { VIDEO_ALLOWED_CONTENT_TYPES } from '../videos.constants';

export class CreateVideoUploadDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  filename: string;

  @IsIn(VIDEO_ALLOWED_CONTENT_TYPES)
  content_type: string;

  @IsInt()
  @Min(1)
  size_bytes: number;
}
