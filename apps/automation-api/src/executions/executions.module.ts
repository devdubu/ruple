import {
  BadRequestException, Body, ConflictException, Controller, Get, Inject, Module, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req, Res,
  type Type,
} from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { ExecutionService, RoutineError, type Clock, type ReceiptResult, type RoutineStore } from '@ruple/automation-server';
import { actorOf, type Reply, type Request } from '../routines/routines.module';
import { ExecutionCommandDto } from './executions.dto';

// M4·M6 실행 건 API. /api/v1/executions 아래. 조회는 "오늘"과 "지난 실행" 두 보기이고, 명령은 루틴 API와 같은 command_ref 규칙을 씁니다.
// 응답 202는 "차량에 취소 요청을 보냈다"이지 취소됐다는 뜻이 아닙니다.

async function respond(reply: Reply, work: Promise<ReceiptResult>) {
  try {
    const result = await work;
    reply.status(result.status);
    return result.body;
  } catch (error) {
    if (error instanceof RoutineError) {
      if (error.code === 'not_found') throw new NotFoundException();
      if (error.code === 'invalid') throw new BadRequestException();
      throw new ConflictException();
    }
    throw error;
  }
}

function parsePositiveInt(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!/^\d{1,3}$/.test(value)) throw new BadRequestException();
  return Number(value);
}

@ApiTags('executions')
@ApiBearerAuth()
@Controller('executions')
export class ExecutionsController {
  constructor(@Inject(ExecutionService) private readonly executions: ExecutionService) {}

  @Get()
  @ApiQuery({ name: 'view', enum: ['today', 'past'], required: false })
  @ApiQuery({ name: 'tz', required: false, description: '화면 시간대. 기본 Asia/Seoul' })
  @ApiQuery({ name: 'cursor', required: false, description: 'past만. 이전 응답의 nextCursor' })
  @ApiQuery({ name: 'limit', required: false, description: 'past만. 1~50, 기본 20' })
  list(
    @Req() request: Request, @Res({ passthrough: true }) reply: Reply,
    @Query('view') view = 'today', @Query('tz') tz?: string, @Query('cursor') cursor?: string, @Query('limit') limit?: string,
  ) {
    const actor = actorOf(request);
    if (view === 'today') {
      if (cursor !== undefined || limit !== undefined) throw new BadRequestException();
      return respond(reply, this.executions.listToday(actor, tz).then((items) => ({ status: 200, body: { items } })));
    }
    if (view === 'past') {
      return respond(reply, this.executions.listPast(actor, { timeZone: tz, cursor, limit: parsePositiveInt(limit) }).then((body) => ({ status: 200, body })));
    }
    throw new BadRequestException();
  }

  @Get(':id')
  get(@Req() request: Request, @Res({ passthrough: true }) reply: Reply, @Param('id', new ParseUUIDPipe()) id: string) {
    return respond(reply, this.executions.get(actorOf(request), id).then((body) => ({ status: 200, body })));
  }

  @Post(':id/snooze')
  snooze(@Req() request: Request, @Res({ passthrough: true }) reply: Reply, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: ExecutionCommandDto) {
    return respond(reply, this.executions.snooze(actorOf(request), id, body));
  }

  @Post(':id/confirm-now')
  confirmNow(@Req() request: Request, @Res({ passthrough: true }) reply: Reply, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: ExecutionCommandDto) {
    return respond(reply, this.executions.confirmNow(actorOf(request), id, body));
  }

  @Post(':id/cancel')
  cancel(@Req() request: Request, @Res({ passthrough: true }) reply: Reply, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: ExecutionCommandDto) {
    return respond(reply, this.executions.cancel(actorOf(request), id, body));
  }

  @Post(':id/retry')
  retry(@Req() request: Request, @Res({ passthrough: true }) reply: Reply, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: ExecutionCommandDto) {
    return respond(reply, this.executions.retry(actorOf(request), id, body));
  }
}

export function createExecutionsModule(store: RoutineStore, clock: Clock): Type {
  @Module({ controllers: [ExecutionsController], providers: [{ provide: ExecutionService, useValue: new ExecutionService(store, clock) }] })
  class ExecutionsModule {}
  return ExecutionsModule;
}
