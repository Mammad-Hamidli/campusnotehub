export type NotificationNewPayload = {
  notification?: Record<string, unknown>;
  refresh?: boolean;
};

export type NotificationReadPayload = {
  ids?: string[];
  all?: boolean;
};

export type DmMessagePayload = {
  peerId: string;
  message?: Record<string, unknown>;
  messageId?: string;
  readAt?: string;
};

export type DmTypingPayload = {
  peerId: string;
  typing: boolean;
};

export type FollowRequestsChangedPayload = {
  action?: 'created' | 'canceled' | 'accepted' | 'rejected';
};

export type RealtimeEvent =
  | { type: 'notification:new'; payload: NotificationNewPayload }
  | { type: 'notification:read'; payload: NotificationReadPayload }
  | { type: 'dm:new'; payload: DmMessagePayload }
  | { type: 'dm:edit'; payload: DmMessagePayload }
  | { type: 'dm:delete'; payload: DmMessagePayload }
  | { type: 'dm:read'; payload: DmMessagePayload }
  | { type: 'dm:typing'; payload: DmTypingPayload }
  | { type: 'follow_requests:changed'; payload?: FollowRequestsChangedPayload }
  | { type: 'connected'; payload: { userId: string } }
  | { type: 'pong'; payload?: { ts?: number } };

export type EmitRequestBody =
  | { userId: string; event: RealtimeEvent }
  | { targets: string[]; event: RealtimeEvent };

