import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { AspirantDiscussionMessage } from "./aspirant-discussion-message.entity";
import { Aspirant } from "../aspirants/aspirant.entity";
import { AspirantDiscussionService } from "./aspirant-discussion.service";
import { AspirantDiscussionController } from "./aspirant-discussion.controller";

@Module({
  imports: [TypeOrmModule.forFeature([AspirantDiscussionMessage, Aspirant])],
  providers: [AspirantDiscussionService],
  controllers: [AspirantDiscussionController],
  exports: [AspirantDiscussionService],
})
export class AspirantDiscussionModule {}
