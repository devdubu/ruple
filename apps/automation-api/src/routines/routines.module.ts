import {
  BadRequestException, Body, ConflictException, Controller, Get, Inject, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Req, Res,
  type Type,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { requestContext } from '@ruple/platform-server';
import { RoutineError, RoutineService, type Actor, type Clock, type ReceiptResult, type RoutineStore } from '@ruple/automation-server';
import { CreateRoutineDto, DeleteRoutineDto, SkipNextDto, ToggleRoutineDto, UpdateRoutineDto } from './routines.dto';

// M3 루틴 관리 API. 경로는 /api/v1/routines 아래이고 공통 인증 가드가 그대로 적용됩니다.
// 응답 상태와 본문은 서비스가 정합니다. 같은 command_ref의 재요청은 처음과 같은 상태·본문을 돌려줍니다.

export type Request = Parameters<typeof requestContext>[0];
export type Reply = { status(code: number): unknown };

/** 공통 가드가 확인한 신원을 서비스가 쓰는 행위자로 바꿉니다. 실행 건 API도 같이 씁니다. */
export function actorOf(request: Request): Actor {
  const principal = requestContext(request).principal;
  if (!principal) throw new BadRequestException();
  return {
    subjectRef: principal.userId,
    deviceRef: principal.deviceId ?? null,
    vehicleRef: principal.vehicleId ?? null,
    // 🚧 개발 신원은 시험 자료로 둡니다. 실제 사용자·시험 프로필 구분은 인증 제공자가 정해진 뒤 맞춥니다.
    dataMode: principal.source === 'development' ? 'test' : 'real',
  };
}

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

@ApiTags('routines')
@ApiBearerAuth()
@Controller('routines')
export class RoutinesController {
  constructor(@Inject(RoutineService) private readonly routines: RoutineService) {}

  @Get()
  async list(@Req() request: Request) {
    return { items: await this.routines.list(actorOf(request)) };
  }

  @Get(':id')
  get(@Req() request: Request, @Param('id', new ParseUUIDPipe()) id: string) {
    return respond({ status() {} }, this.routines.get(actorOf(request), id).then((body) => ({ status: 200, body })));
  }

  @Post()
  create(@Req() request: Request, @Res({ passthrough: true }) reply: Reply, @Body() body: CreateRoutineDto) {
    return respond(reply, this.routines.create(actorOf(request), body));
  }

  @Patch(':id')
  update(@Req() request: Request, @Res({ passthrough: true }) reply: Reply, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: UpdateRoutineDto) {
    return respond(reply, this.routines.update(actorOf(request), id, body));
  }

  @Post(':id/toggle')
  toggle(@Req() request: Request, @Res({ passthrough: true }) reply: Reply, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: ToggleRoutineDto) {
    return respond(reply, this.routines.toggle(actorOf(request), id, body));
  }

  @Post(':id/delete')
  remove(@Req() request: Request, @Res({ passthrough: true }) reply: Reply, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: DeleteRoutineDto) {
    return respond(reply, this.routines.remove(actorOf(request), id, body));
  }

  @Post(':id/skip-next')
  skipNext(@Req() request: Request, @Res({ passthrough: true }) reply: Reply, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: SkipNextDto) {
    return respond(reply, this.routines.skipNext(actorOf(request), id, body));
  }
}

export function createRoutinesModule(store: RoutineStore, clock: Clock): Type {
  @Module({ controllers: [RoutinesController], providers: [{ provide: RoutineService, useValue: new RoutineService(store, clock) }] })
  class RoutinesModule {}
  return RoutinesModule;
}
