import {
  Injectable,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  Inject,
  forwardRef,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository, QueryFailedError } from "typeorm";
import { Vote } from "./vote.entity";
import { VotingWindow } from "./voting-window.entity";
import { CastVoteDto } from "./dto/cast-vote.dto";
import { SetVotingWindowDto } from "./dto/set-voting-window.dto";
import { UsersService } from "../users/users.service";
import { WardsService } from "../wards/wards.service";
import { AspirantsService } from "../aspirants/aspirants.service";
import { NotificationsService } from "../notifications/notifications.service";

@Injectable()
export class VotesService {
  constructor(
    @InjectRepository(Vote) private readonly repo: Repository<Vote>,
    @InjectRepository(VotingWindow)
    private readonly votingWindowRepo: Repository<VotingWindow>,
    private readonly usersService: UsersService,
    private readonly wardsService: WardsService,
    @Inject(forwardRef(() => AspirantsService))
    private readonly aspirantsService: AspirantsService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async castVote(userId: number, dto: CastVoteDto) {
    // Check voting window and get the active window
    await this.checkVotingWindow();
    const activeWindow = await this.getActiveVotingWindow();
    if (!activeWindow) {
      throw new BadRequestException("No voting window is currently active");
    }

    // Per-user uniqueness within this voting window
    const exists = await this.repo.findOne({
      where: { userId, votingWindowId: activeWindow.id },
    });
    if (exists)
      throw new BadRequestException(
        "You have already voted in this voting window",
      );

    // Validate aspirant exists
    const aspirant = await this.aspirantsService.findOne(dto.aspirantId);
    if (!aspirant) throw new NotFoundException("Aspirant not found");
    if (aspirant.isActive === false)
      throw new BadRequestException(
        "This aspirant has withdrawn candidacy and cannot receive votes",
      );

    // A candidate cannot vote for themselves in the primary.
    if (aspirant.userId != null && aspirant.userId === userId)
      throw new ForbiddenException("You cannot vote for yourself");

    // Election scoping: the aspirant must be contesting in the election of
    // the active voting window. The web client only lists candidates for
    // the selected election/constituency, but the API must enforce it too —
    // otherwise any aspirantId from any election/ward can receive votes in
    // whatever window happens to be open. Legacy rows missing either id
    // are not blocked by this check.
    if (
      activeWindow.electionId != null &&
      aspirant.electionId != null &&
      Number(aspirant.electionId) !== Number(activeWindow.electionId)
    )
      throw new BadRequestException(
        "This aspirant is not contesting in the active election",
      );

    // Constituency scoping: when the aspirant carries a constituencyId, the
    // voter must have that constituency saved for the window's election
    // type (users participate at multiple governance levels, so membership
    // in their saved constituency for that level is the rule). For
    // municipal-corporation elections with both ward ids present, the ward
    // must also match. Legacy rows without these ids are not blocked.
    const electionType = activeWindow.election?.type;
    if (
      aspirant.constituencyId != null ||
      electionType === "municipal_corporation"
    ) {
      const voter = await this.usersService.findById(userId);
      if (aspirant.constituencyId != null) {
        const constituencyFieldByType: Record<string, string> = {
          lok_sabha: "lokSabhaConstituencyId",
          state_assembly: "stateAssemblyConstituencyId",
          municipal_corporation: "municipalCorporationConstituencyId",
          gram_panchayat: "gramPanchayatConstituencyId",
        };
        const field =
          electionType != null
            ? constituencyFieldByType[electionType]
            : undefined;
        const voterConstituencyId = field
          ? (voter as unknown as Record<string, unknown> | null)?.[field]
          : undefined;
        const inScope = field
          ? Number(voterConstituencyId) === Number(aspirant.constituencyId)
          : [
              voter?.lokSabhaConstituencyId,
              voter?.stateAssemblyConstituencyId,
              voter?.municipalCorporationConstituencyId,
              voter?.gramPanchayatConstituencyId,
            ].some(
              (saved) =>
                saved != null &&
                Number(saved) === Number(aspirant.constituencyId),
            );
        if (!inScope)
          throw new BadRequestException(
            "You can only vote for aspirants in your constituency",
          );
      }
      if (
        electionType === "municipal_corporation" &&
        aspirant.wardId != null &&
        voter?.wardId != null &&
        Number(aspirant.wardId) !== Number(voter.wardId)
      )
        throw new BadRequestException(
          "You can only vote for aspirants in your ward",
        );
    }

    // Check if user has any interaction
    const hasInteracted = await this.usersService.hasAnyInteraction(userId);
    if (!hasInteracted) {
      throw new BadRequestException(
        "You must interact (via chat, meeting, direct meet, or phone call) before voting",
      );
    }

    try {
      return await this.repo.save(
        this.repo.create({
          aspirantId: dto.aspirantId,
          wardId: aspirant.wardId ?? undefined,
          userId,
          votingWindowId: activeWindow.id,
        }),
      );
    } catch (e) {
      // The (userId, votingWindowId) unique constraint is the real guard: it
      // closes the check-then-insert race where two concurrent requests both
      // pass the "already voted" check above and try to insert. Surface it as a
      // clean 409 instead of a 500.
      if (
        e instanceof QueryFailedError &&
        (e as { code?: string }).code === "23505"
      ) {
        throw new ConflictException(
          "You have already voted in this voting window",
        );
      }
      throw e;
    }
  }

  async wardResults(wardId: number) {
    return this.repo
      .createQueryBuilder("vote")
      .leftJoin("vote.aspirant", "aspirant")
      .select("vote.aspirantId", "aspirantId")
      .addSelect("aspirant.name", "aspirantName")
      .addSelect("COUNT(vote.id)", "totalVotes")
      .where("vote.wardId = :wardId", { wardId })
      .groupBy("vote.aspirantId")
      .addGroupBy("aspirant.name")
      .orderBy('"totalVotes"', "DESC")
      .getRawMany();
  }

  findUserVote(userId: number, wardId: number) {
    return this.repo.findOne({ where: { userId, wardId } });
  }

  async hasUserVotedInActiveWindow(userId: number): Promise<boolean> {
    const window = await this.getActiveVotingWindow();
    if (!window) return false;
    const vote = await this.repo.findOne({
      where: { userId, votingWindowId: window.id },
    });
    return !!vote;
  }

  async countByAspirantIds(
    aspirantIds: number[],
  ): Promise<Record<number, number>> {
    if (!aspirantIds.length) return {};

    const activeWindow = await this.getActiveVotingWindow();
    const qb = this.repo
      .createQueryBuilder("vote")
      .select("vote.aspirantId", "aspirantId")
      .addSelect("COUNT(vote.id)", "count")
      .where("vote.aspirantId IN (:...aspirantIds)", { aspirantIds });

    if (activeWindow) {
      qb.andWhere("vote.votingWindowId = :windowId", {
        windowId: activeWindow.id,
      });
    }

    const results = await qb.groupBy("vote.aspirantId").getRawMany();
    const map: Record<number, number> = {};
    for (const r of results) {
      map[Number(r.aspirantId)] = Number(r.count);
    }
    return map;
  }

  count() {
    return this.repo.count();
  }

  // Voting Window Management
  async setVotingWindow(dto: SetVotingWindowDto) {
    // Deactivate all existing windows using query builder
    await this.votingWindowRepo
      .createQueryBuilder()
      .update()
      .set({ isActive: false })
      .execute();

    // Create new active window linked to election
    const window = this.votingWindowRepo.create({
      startTime: new Date(dto.startTime),
      endTime: new Date(dto.endTime),
      description: dto.description,
      electionId: dto.electionId,
      isActive: true,
    });

    const saved = await this.votingWindowRepo.save(window);

    // Fan out the in-app notification to every active user OFF the request
    // path. At ~75k users this broadcast takes ~15-20s; awaiting it inline
    // would block the admin's HTTP response and, at higher scale, cross the
    // ALB/Nginx 60s timeout. setImmediate defers it to after the response is
    // sent. Best-effort & fire-and-forget — failures must not affect window
    // creation. (A job queue like BullMQ would be the heavier alternative.)
    setImmediate(() => {
      void (async () => {
        try {
          const withRelations = await this.votingWindowRepo.findOne({
            where: { id: saved.id },
            relations: ["election"],
          });
          await this.notificationsService.notifyVotingWindowOpened({
            startTime: Number(saved.startTime),
            endTime: Number(saved.endTime),
            description: saved.description ?? null,
            electionName: withRelations?.election?.name ?? null,
          });
        } catch {
          /* best-effort */
        }
      })();
    });

    return saved;
  }

  async getActiveVotingWindow() {
    return this.votingWindowRepo.findOne({
      where: { isActive: true },
      relations: ["election"],
      order: { createdAt: "DESC" },
    });
  }

  async getAllVotingWindows() {
    return this.votingWindowRepo.find({
      relations: ["election"],
      order: { createdAt: "DESC" },
    });
  }

  async isVotingAllowed(): Promise<boolean> {
    const window = await this.getActiveVotingWindow();
    if (!window) return false;

    // startTime / endTime arrive as epoch-ms numbers via the entity transformer.
    const nowMs = Date.now();
    return nowMs >= Number(window.startTime) && nowMs <= Number(window.endTime);
  }

  async checkVotingWindow() {
    const allowed = await this.isVotingAllowed();
    if (!allowed) {
      const window = await this.getActiveVotingWindow();
      if (!window) {
        throw new BadRequestException("No voting window is currently active");
      }

      const nowMs = Date.now();
      const startsAt = Number(window.startTime);
      const closedAt = Number(window.endTime);
      if (nowMs < startsAt) {
        throw new BadRequestException({
          message: "Voting has not started yet.",
          startsAt,
        });
      }
      if (nowMs > closedAt) {
        throw new BadRequestException({
          message: "Voting has ended.",
          closedAt,
        });
      }
    }
  }
}
