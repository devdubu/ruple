import { Body, Controller, Get, HttpCode, Inject, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { EvidenceService } from '@ruple/context-server';
import { answer, principalOf, type Request } from '../proposals/http';
import { GeofencesQuery, parseEvidence } from './evidence.dto';

export const EVIDENCE = Symbol('EvidenceService');

// What the car collector sends and the zones it should watch. The owner is always the verified identity.
@ApiTags('context-evidence')
@ApiBearerAuth()
@Controller('context')
export class EvidenceController {
  constructor(@Inject(EVIDENCE) private readonly evidence: EvidenceService) {}

  @Post('evidence')
  @HttpCode(200)
  ingest(@Req() request: Request, @Body() body: unknown) {
    return answer(this.evidence.ingest(principalOf(request), parseEvidence(body)));
  }

  @Get('geofences')
  geofences(@Req() request: Request, @Query() query: GeofencesQuery) {
    return answer(this.evidence.geofences(principalOf(request), query.dataOrigin));
  }
}
