import { BadRequestException, type ArgumentMetadata, type PipeTransform } from '@nestjs/common';

/** For a query parameter the route cannot work without: `@Query('name', RequiredQueryPipe)`. */
export class RequiredQueryPipe implements PipeTransform {
  transform(value: unknown, { data }: ArgumentMetadata): string {
    if (typeof value !== 'string' || !value.trim()) throw new BadRequestException(`${data} is required.`);
    return value;
  }
}
