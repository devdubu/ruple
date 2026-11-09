import { BadRequestException, ConflictException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ContextError } from '@ruple/context-server';
import { requestContext } from '@ruple/platform-server';

export type Request = Parameters<typeof requestContext>[0];

export function principalOf(request: Request) {
  const principal = requestContext(request).principal;
  if (!principal) throw new UnauthorizedException();
  return principal;
}

export async function answer<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof ContextError) {
      if (error.code === 'NOT_FOUND') throw new NotFoundException();
      if (error.code === 'CONFLICT') throw new ConflictException();
      throw new BadRequestException();
    }
    throw error;
  }
}
