import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import type { PlaceService } from '@ruple/context-server';
import { IsBoolean } from 'class-validator';
import { answer, principalOf, type Request } from '../proposals/http';

export const PLACES = Symbol('PlaceService');

class SetLearningDto {
  @ApiProperty({ description: 'true면 이 장소로 학습하지 않습니다.' })
  @IsBoolean() excluded!: boolean;
}

// What the user sees and controls about learned places. Draft contract: contracts/drafts/context-learned-places
@ApiTags('context-places')
@ApiBearerAuth()
@Controller('context')
export class PlacesController {
  constructor(@Inject(PLACES) private readonly places: PlaceService) {}

  @Get('places')
  list(@Req() request: Request) {
    return answer(this.places.list(principalOf(request).userId));
  }

  @Post('places/:placeId/learning')
  @HttpCode(200)
  setLearning(@Req() request: Request, @Param('placeId', new ParseUUIDPipe()) placeId: string, @Body() body: SetLearningDto) {
    return answer(this.places.setLearning(principalOf(request).userId, placeId, body.excluded));
  }

  @Post('places/:placeId/forget')
  @HttpCode(200)
  forget(@Req() request: Request, @Param('placeId', new ParseUUIDPipe()) placeId: string) {
    return answer(this.places.forget(principalOf(request).userId, placeId));
  }

  @Post('proposals/:proposalId/release')
  @HttpCode(200)
  release(@Req() request: Request, @Param('proposalId', new ParseUUIDPipe()) proposalId: string) {
    return answer(this.places.release(principalOf(request), proposalId));
  }
}
