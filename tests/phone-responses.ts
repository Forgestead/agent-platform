/**
 * 폰 웹앱이 적어 둔 응답 모양이 플랫폼이 실제로 주는 것과 맞는지. 폰은 플랫폼의 코드를 가져오지 않고 쓰는 칸만 스스로 적으므로,
 * 플랫폼이 칸을 바꿔도 두 쪽의 타입 검사는 모두 통과한다. 여기서만 둘을 나란히 놓고 본다. 맞지 않으면 이 폴더의 타입 검사가 실패한다.
 */
import type * as devAgent from '../apps/dev/server/src/api/agent.ts';
import type { NotificationList } from '../apps/dev/server/src/api/common.ts';
import type * as devLists from '../apps/dev/server/src/api/lists.ts';
import type * as devPlan from '../apps/dev/server/src/api/plan.ts';
import type * as devResearch from '../apps/dev/server/src/api/research.ts';
import type { ProjectList, RepoListResult } from '../apps/dev/server/src/api/settings.ts';
import type { WatchOverview } from '../apps/dev/server/src/api/watch.ts';
import type { WorkspaceThread } from '../apps/dev/server/src/api/workspace.ts';
import type * as phoneDev from '../apps/platform/phone/src/lib/dev.ts';
import type * as phoneResearch from '../apps/platform/phone/src/lib/research.ts';
import type { RawEvent } from '../apps/platform/phone/src/lib/timeline.ts';
import type * as phoneVideo from '../apps/platform/phone/src/lib/video.ts';
import type { FlowView } from '../apps/research/server/src/api/flow.ts';
import type * as lab from '../apps/research/server/src/api/harness.ts';
import type * as research from '../apps/research/server/src/api/views.ts';
import type { ChatTurn } from '../apps/video/server/src/api/chat.ts';
import type { CheckView } from '../apps/video/server/src/api/check.ts';
import type * as lecture from '../apps/video/server/src/api/lecture.ts';
import type { GroupView, LectureView } from '../apps/video/server/src/api/playlist.ts';
import type { PublishKitView } from '../apps/video/server/src/api/publish-kit.ts';
import type { ReviewView } from '../apps/video/server/src/api/review.ts';
import type { ShortView } from '../apps/video/server/src/api/short.ts';
import type * as video from '../apps/video/server/src/api/types.ts';

/** 플랫폼이 주는 `Sent` 를 폰이 `Read` 로 읽을 수 있다. */
type Reads<Read, Sent extends Read> = [Read, Sent];

export type Dev = [
  Reads<phoneDev.DevOverview, devAgent.AgentOverview>,
  Reads<phoneDev.DevSessionDetail, devAgent.AgentSessionDetail>,
  Reads<phoneDev.SessionChat, devAgent.SessionChat>,
  Reads<phoneDev.OpenIssues, devAgent.OpenIssueList>,
  Reads<phoneDev.IssueProjects, ProjectList>,
  Reads<phoneDev.RepoList, RepoListResult>,
  Reads<{ readonly items: readonly phoneDev.Notice[] }, NotificationList>,
  Reads<phoneDev.AskList, devLists.ResearchOverview>,
  Reads<phoneDev.AskOptions, devResearch.ResearchOptions>,
  Reads<phoneDev.AskThread, devResearch.ResearchThread>,
  Reads<{ readonly routines: readonly phoneDev.Routine[] }, devLists.RoutineList>,
  Reads<phoneDev.WorkspaceList, devLists.WorkspaceOverview>,
  Reads<phoneDev.WorkspaceThreadRow, devLists.WorkspaceThreadRow>,
  Reads<phoneDev.WorkspaceThread, WorkspaceThread>,
  Reads<phoneDev.PlanList, devPlan.PlanList>,
  Reads<phoneDev.Plan, devPlan.PlanView>,
  Reads<{ readonly candidates: readonly phoneDev.Candidate[] }, WatchOverview>,
];

export type Research = [
  Reads<phoneResearch.ResearchProject, research.ProjectView>,
  Reads<phoneResearch.ResearchJob, research.JobView>,
  Reads<{ readonly jobs: readonly phoneResearch.ResearchJob[] }, research.ActiveJobsView>,
  Reads<RawEvent, research.JobEventView>,
  Reads<phoneResearch.Experiment, research.ExperimentView>,
  Reads<phoneResearch.ChatTurn, research.ChatTurn>,
  Reads<phoneResearch.Flow, FlowView>,
  Reads<phoneResearch.Handoff, lab.HandoffView>,
  Reads<phoneResearch.LabRun, lab.RunView>,
  Reads<phoneResearch.LabStatus, lab.HarnessStatusView>,
  Reads<phoneResearch.LabLoop, lab.LoopView>,
  Reads<phoneResearch.LabMessage, lab.ManagerMessageView>,
  Reads<phoneResearch.LabTask, lab.TaskView>,
  Reads<phoneResearch.LabTaskDetail, lab.HarnessTaskDetail>,
  Reads<phoneResearch.LabRecap, lab.RecapView>,
  Reads<phoneResearch.LabApproval, lab.ApprovalView>,
  Reads<phoneResearch.ResearchOverview, research.OverviewView>,
  Reads<phoneResearch.ClaimCheck, research.ClaimCheckView>,
  Reads<phoneResearch.Claim, lab.ClaimStatus>,
];

export type Video = [
  Reads<phoneVideo.VideoProject, video.ProjectSummary>,
  Reads<phoneVideo.VideoProjectDetail, video.ProjectDetail>,
  Reads<phoneVideo.VideoJob, video.JobView>,
  Reads<phoneVideo.VideoJobDetail, video.JobDetail>,
  Reads<phoneVideo.VideoChatTurn, ChatTurn>,
  Reads<phoneVideo.Episode, lecture.EpisodeView>,
  Reads<phoneVideo.VideoCheck, CheckView>,
  Reads<phoneVideo.VideoReview, ReviewView>,
  Reads<phoneVideo.VideoKit, PublishKitView>,
  Reads<phoneVideo.VideoShort, ShortView>,
  Reads<phoneVideo.Lecture, LectureView>,
  Reads<phoneVideo.VideoGroup, GroupView>,
  Reads<phoneVideo.LectureSettings, lecture.LectureSettings>,
  Reads<phoneVideo.StageView, video.StageView>,
  Reads<{ readonly connected: boolean }, lecture.YouTubeStatus>,
];
