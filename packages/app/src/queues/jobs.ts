export interface DialJobData {
  leadId: string;
  orgId: string;
  /** Skip the job if the lead has been dialed since it was queued, so a waiting call never doubles up. */
  expectedDialAttempts?: number;
}

export interface MetaFetchLeadJobData {
  orgId: string;
  leadgenId: string;
  pageId: string;
}

export interface CallWatchdogJobData {
  callId: string;
  stage: "NO_ANSWER_CHECK" | "NO_ON_END_CHECK";
}

export interface PostCallJobData {
  callId: string;
}

export interface WhatsappSendJobData {
  messageId: string;
}

export interface GeneratePostAssetsJobData {
  postId: string;
}

export interface PublishPostChannelJobData {
  postChannelId: string;
}
