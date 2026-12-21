export type ConnectorCapability = {
  resourceTypes: string[];
  readOnly: true;
  scopes: string[];
};

export type ConnectorChange<T = unknown> = {
  externalId: string;
  externalVersion?: string;
  changedAt: string;
  payload: T;
};

export interface ReadOnlyConnector {
  describeCapabilities(): ConnectorCapability;
  healthCheck(): Promise<{ ok: boolean; checkedAt: string }>;
  pullChanges(cursor: string | null, limit: number): Promise<{
    changes: ConnectorChange[];
    nextCursor: string | null;
  }>;
  getResource(externalId: string): Promise<ConnectorChange | null>;
}

// No write/action execution interface is exposed in V0.1.
