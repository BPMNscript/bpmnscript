// The fixture adapter covers deploy, start, task list, and task completion.
// Everything else here goes straight at restBaseUrl().
//
// Every e2e file shares one engine. The deploy sweep puts each of its rows,
// every example among them, in a tenant of its own, and every other file
// deploys into the default tenant, so each query, message and signal below
// that is not already pinned to an instance says `withoutTenantId`.

import { expect } from 'vitest';

import type { ActiveTask, FixtureAdapter } from '../fixtures/index.js';
import { rebuildThroughDsl } from './pipeline.js';

export async function assertOk(
  response: Response,
  context: string,
): Promise<void> {
  if (!response.ok) {
    const body = await response.text().catch(() => '<unreadable>');
    throw new Error(
      `Operaton REST error [${context}]: HTTP ${response.status}: ${body}`,
    );
  }
}

export async function engineGet<T>(
  fixture: FixtureAdapter,
  resource: string,
  context: string,
): Promise<T> {
  const response = await fetch(fixture.restBaseUrl() + resource);
  await assertOk(response, context);
  return (await response.json()) as T;
}

async function engineSend(
  fixture: FixtureAdapter,
  resource: string,
  body: unknown,
  context: string,
  method: 'POST' | 'PUT' = 'POST',
): Promise<Response> {
  const response = await fetch(fixture.restBaseUrl() + resource, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  await assertOk(response, context);
  return response;
}

export async function correlateMessage(
  fixture: FixtureAdapter,
  messageName: string,
  processInstanceId: string,
): Promise<void> {
  await engineSend(
    fixture,
    '/engine-rest/message',
    { messageName, processInstanceId },
    `correlateMessage(${messageName})`,
  );
}

// With no instance named, the engine matches the message against every
// deployed message start event; `resultEnabled` makes the response name the
// instance it created.
export async function startByMessage(
  fixture: FixtureAdapter,
  messageName: string,
): Promise<string> {
  const response = await engineSend(
    fixture,
    '/engine-rest/message',
    { messageName, resultEnabled: true, withoutTenantId: true },
    `startByMessage(${messageName})`,
  );
  const results = (await response.json()) as Array<{
    processInstance: { id: string };
  }>;
  const id = results[0]?.processInstance?.id;
  if (id === undefined) {
    throw new Error(`no instance started by message '${messageName}'`);
  }
  return id;
}

// Broadcast to every subscription in the engine, which is what a signal start
// event subscribes to at deployment.
export async function broadcastSignal(
  fixture: FixtureAdapter,
  name: string,
): Promise<void> {
  await engineSend(
    fixture,
    '/engine-rest/signal',
    { name, withoutTenantId: true },
    `broadcastSignal(${name})`,
  );
}

export interface EngineJob {
  id: string;
  processDefinitionKey: string;
  jobDefinitionId: string;
  suspended: boolean;
  priority: number;
}

// A timer start event parks a job at deployment, with no instance behind it.
export async function jobsOf(
  fixture: FixtureAdapter,
  processDefinitionKey: string,
): Promise<EngineJob[]> {
  return engineGet<EngineJob[]>(
    fixture,
    `/engine-rest/job?withoutTenantId=true&processDefinitionKey=${encodeURIComponent(processDefinitionKey)}`,
    `jobsOf(${processDefinitionKey})`,
  );
}

export async function jobsOfInstance(
  fixture: FixtureAdapter,
  processInstanceId: string,
): Promise<EngineJob[]> {
  return engineGet<EngineJob[]>(
    fixture,
    `/engine-rest/job?processInstanceId=${encodeURIComponent(processInstanceId)}`,
    `jobsOfInstance(${processInstanceId})`,
  );
}

export interface JobDefinition {
  id: string;
  jobType: string;
  jobConfiguration: string;
}

// The engine creates one job definition per activity that needs a job, so an
// activity without an async continuation has none; a repeated activity is two
// activities to the engine, `<id>#multiInstanceBody` and `<id>`, each with its
// own.
export async function jobDefinitionsFor(
  fixture: FixtureAdapter,
  processDefinitionKey: string,
  activityId: string,
): Promise<JobDefinition[]> {
  return engineGet<JobDefinition[]>(
    fixture,
    `/engine-rest/job-definition?withoutTenantId=true&processDefinitionKey=${encodeURIComponent(processDefinitionKey)}&activityIdIn=${encodeURIComponent(activityId)}`,
    `jobDefinitionsFor(${activityId})`,
  );
}

// A suspended job definition stamps its state onto jobs created later too,
// which is what holds an async continuation still long enough to observe
// instead of racing the job executor for it.
export async function setJobDefinitionSuspended(
  fixture: FixtureAdapter,
  jobDefinitionId: string,
  suspended: boolean,
): Promise<void> {
  await engineSend(
    fixture,
    `/engine-rest/job-definition/${encodeURIComponent(jobDefinitionId)}/suspended`,
    { suspended, includeJobs: true },
    `setJobDefinitionSuspended(${jobDefinitionId}, ${suspended})`,
    'PUT',
  );
}

export async function executeJob(
  fixture: FixtureAdapter,
  jobId: string,
): Promise<void> {
  const response = await fetch(
    `${fixture.restBaseUrl()}/engine-rest/job/${encodeURIComponent(jobId)}/execute`,
    { method: 'POST' },
  );
  await assertOk(response, `executeJob(${jobId})`);
}

export interface HistoricProcessInstance {
  id: string;
  processDefinitionKey: string;
  processDefinitionId: string;
  businessKey: string | null;
  endTime: string | null;
}

// Running and finished alike, which is how an instance nothing points at is
// found: a broadcast signal and a fired timer job both create one without
// naming it in their response.
export async function historicInstances(
  fixture: FixtureAdapter,
  processDefinitionKey: string,
): Promise<HistoricProcessInstance[]> {
  return engineGet<HistoricProcessInstance[]>(
    fixture,
    `/engine-rest/history/process-instance?withoutTenantId=true&processDefinitionKey=${encodeURIComponent(processDefinitionKey)}`,
    `historicInstances(${processDefinitionKey})`,
  );
}

// One deployment of several files, named by the resource name each is deployed
// under. A `deployment://` script resolves against these names, so the process
// and the scripts it loads must share one deployment. A tenant id puts every
// definition of the deployment in that tenant.
export async function deployFiles(
  fixture: FixtureAdapter,
  deploymentName: string,
  files: Readonly<Record<string, string>>,
  tenantId?: string,
): Promise<string> {
  const form = new FormData();
  form.append('deployment-name', deploymentName);
  if (tenantId !== undefined) {
    form.append('tenant-id', tenantId);
  }
  for (const [name, content] of Object.entries(files)) {
    form.append(name, new Blob([content]), name);
  }
  const response = await fetch(
    `${fixture.restBaseUrl()}/engine-rest/deployment/create`,
    { method: 'POST', body: form },
  );
  await assertOk(response, `deployFiles(${deploymentName})`);
  return ((await response.json()) as { id: string }).id;
}

export interface DeployedDefinition {
  id: string;
  key: string;
}

// What a deployment turned into: the engine lists one definition per
// executable process, so a process a rebuild lost is a key missing here.
export async function deploymentDefinitions(
  fixture: FixtureAdapter,
  deploymentId: string,
): Promise<DeployedDefinition[]> {
  return engineGet<DeployedDefinition[]>(
    fixture,
    `/engine-rest/process-definition?deploymentId=${encodeURIComponent(deploymentId)}`,
    `deploymentDefinitions(${deploymentId})`,
  );
}

// The human task of the case a call activity started. The case instance is
// found through the process instance that called it, and a task of the case is
// not one of the process's own, so `getActiveTasks` never lists it.
export async function caseTaskOf(
  fixture: FixtureAdapter,
  processInstanceId: string,
): Promise<{ id: string }> {
  const tasks = await waitFor(
    async () => {
      const instances = await engineGet<{ id: string }[]>(
        fixture,
        `/engine-rest/case-instance?superProcessInstance=${encodeURIComponent(processInstanceId)}`,
        `caseTaskOf(${processInstanceId}) case instance`,
      );
      if (instances[0] === undefined) {
        return [];
      }
      return engineGet<{ id: string }[]>(
        fixture,
        `/engine-rest/task?caseInstanceId=${encodeURIComponent(instances[0].id)}`,
        `caseTaskOf(${processInstanceId}) tasks`,
      );
    },
    (list) => list.length > 0,
  );
  if (tasks[0] === undefined) {
    throw new Error(`no case task under process instance ${processInstanceId}`);
  }
  return tasks[0];
}

export interface HistoricVariable {
  name: string;
  value: unknown;
  type: string;
}

// Running and finished alike: the runtime forgets an instance's variables the
// moment it ends, and history is where a finished step's output is read.
export async function historicVariables(
  fixture: FixtureAdapter,
  processInstanceId: string,
): Promise<HistoricVariable[]> {
  return engineGet<HistoricVariable[]>(
    fixture,
    `/engine-rest/history/variable-instance?processInstanceId=${encodeURIComponent(processInstanceId)}`,
    `historicVariables(${processInstanceId})`,
  );
}

export async function variablesOf(
  fixture: FixtureAdapter,
  processInstanceId: string,
): Promise<Record<string, unknown>> {
  return Object.fromEntries(
    (await historicVariables(fixture, processInstanceId)).map((v) => [
      v.name,
      v.value,
    ]),
  );
}

export interface HistoricActivityInstance {
  activityId: string;
  activityName: string | null;
  endTime: string | null;
  canceled: boolean;
}

export async function historicActivities(
  fixture: FixtureAdapter,
  processInstanceId: string,
): Promise<HistoricActivityInstance[]> {
  return engineGet<HistoricActivityInstance[]>(
    fixture,
    `/engine-rest/history/activity-instance?processInstanceId=${encodeURIComponent(processInstanceId)}`,
    `historicActivities(${processInstanceId})`,
  );
}

// The ids of the finished activity instances an instance ran, in start order
// (the engine's own `occurrence` order is the order the history events were
// flushed, which differs for compensation handlers). The start time has
// millisecond resolution, so activities that must be told apart by order need
// a step long enough to start in a later millisecond.
export async function activityIdsByStart(
  fixture: FixtureAdapter,
  processInstanceId: string,
): Promise<string[]> {
  const activities = await waitFor(
    () =>
      engineGet<HistoricActivityInstance[]>(
        fixture,
        `/engine-rest/history/activity-instance?processInstanceId=${encodeURIComponent(processInstanceId)}&sortBy=startTime&sortOrder=asc`,
        `activityIdsByStart(${processInstanceId})`,
      ),
    (list) => list.every((a) => a.endTime !== null),
  );
  return activities.map((a) => a.activityId);
}

// Id and element type of each finished activity instance, in start order (ties
// within a millisecond fall either way, so a comparison sorts them): the
// type tells a thrown message's behaviour apart from a plain pass-through.
export async function activitiesByStart(
  fixture: FixtureAdapter,
  processInstanceId: string,
): Promise<string[]> {
  const activities = await waitFor(
    () =>
      engineGet<(HistoricActivityInstance & { activityType: string })[]>(
        fixture,
        `/engine-rest/history/activity-instance?processInstanceId=${encodeURIComponent(processInstanceId)}&sortBy=startTime&sortOrder=asc`,
        `activitiesByStart(${processInstanceId})`,
      ),
    (list) => list.every((a) => a.endTime !== null),
  );
  return activities.map((a) => `${a.activityId}:${a.activityType}`);
}

export interface EventSubscription {
  activityId: string;
  eventType: string;
  eventName: string;
  processInstanceId: string;
}

// Which trigger an instance is parked on: a message catch holds a `message`
// subscription while the token sits at it, gone once the message is consumed.
export async function eventSubscriptions(
  fixture: FixtureAdapter,
  processInstanceId: string,
): Promise<EventSubscription[]> {
  return engineGet<EventSubscription[]>(
    fixture,
    `/engine-rest/event-subscription?processInstanceId=${encodeURIComponent(processInstanceId)}`,
    `eventSubscriptions(${processInstanceId})`,
  );
}

// The single-instance resource, not the collection query: the runtime
// collection has no `processInstanceId` filter, so a query built on that name
// answers for every instance the shared engine holds. A 404 means the
// instance left the runtime, which for a process nothing cancels means it
// ran to its end.
export async function isRunning(
  fixture: FixtureAdapter,
  processInstanceId: string,
): Promise<boolean> {
  const response = await fetch(
    `${fixture.restBaseUrl()}/engine-rest/process-instance/${encodeURIComponent(processInstanceId)}`,
  );
  if (response.status === 404) {
    return false;
  }
  await assertOk(response, `isRunning(${processInstanceId})`);
  return true;
}

// Operaton's REST API is eventually consistent, so the state after a correlated
// message, a completed task, or a fired event can stay invisible to a query for
// a moment. Polls, then hands back the last value read, so a real mismatch
// still fails the caller's assertion, just later.
export async function waitFor<T>(
  probe: () => Promise<T>,
  predicate: (value: T) => boolean,
  timeoutMs = 10_000,
): Promise<T> {
  const start = Date.now();
  let value = await probe();
  while (!predicate(value) && Date.now() - start < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    value = await probe();
  }
  return value;
}

// Returns rather than throws on timeout, so an instance that never finishes
// fails the caller's assertion instead of hanging.
export async function waitUntilFinished(
  fixture: FixtureAdapter,
  processInstanceId: string,
  timeoutMs?: number,
): Promise<boolean> {
  const running = await waitFor(
    () => isRunning(fixture, processInstanceId),
    (stillRunning) => !stillRunning,
    timeoutMs,
  );
  return !running;
}

/** Starts `key`, asserts the instance ends and returns its id. */
export async function runToEnd(
  fixture: FixtureAdapter,
  key: string,
  variables: Record<string, unknown> = {},
): Promise<string> {
  const { processInstanceId } = await fixture.startProcess(key, variables);
  expect(await waitUntilFinished(fixture, processInstanceId)).toBe(true);
  return processInstanceId;
}

export async function variablesAfterRun(
  fixture: FixtureAdapter,
  key: string,
  variables: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  return variablesOf(fixture, await runToEnd(fixture, key, variables));
}

export type Variant = 'original' | 'rebuilt';

export const same = <T>(expected: T): Record<Variant, T> => ({
  original: expected,
  rebuilt: expected,
});

// Both variants carry the same process key and a key starts its latest
// version, so `run` reaches the variant deployed just before it. Deploying the
// rebuild also replaces the original's start subscriptions, so a signal or
// message start never reaches both. A variant whose deployment holds no
// definition for `key` would let `run` start the other variant's, so each
// deployment must hold exactly that one definition.
export async function deployBoth<T>(
  fixture: FixtureAdapter,
  key: string,
  xml: string,
  run: (variant: Variant) => Promise<T>,
  files: Readonly<Record<string, string>> = {},
): Promise<Record<Variant, T>> {
  const sources = {
    original: xml,
    rebuilt: (await rebuildThroughDsl(xml)).xml,
  };
  const results = {} as Record<Variant, T>;
  for (const variant of ['original', 'rebuilt'] as const) {
    const deploymentId = await deployFiles(fixture, `${key}-${variant}`, {
      [`${key}.bpmn`]: sources[variant],
      ...files,
    });
    expect(
      (await deploymentDefinitions(fixture, deploymentId)).map((d) => d.key),
      `${variant} deployment`,
    ).toEqual([key]);
    results[variant] = await run(variant);
  }
  return results;
}

export async function waitForTasks(
  fixture: FixtureAdapter,
  processInstanceId: string,
  predicate: (tasks: ActiveTask[]) => boolean,
  timeoutMs = 10_000,
): Promise<ActiveTask[]> {
  return waitFor(
    () => fixture.getActiveTasks(processInstanceId),
    predicate,
    timeoutMs,
  );
}

export function activeTaskKeys(
  tasks: Array<{ taskDefinitionKey: string }>,
): string[] {
  return tasks.map((task) => task.taskDefinitionKey).sort();
}

export async function waitForTaskKeys(
  fixture: FixtureAdapter,
  processInstanceId: string,
  predicate: (keys: string[]) => boolean,
): Promise<string[]> {
  const tasks = await waitForTasks(fixture, processInstanceId, (t) =>
    predicate(activeTaskKeys(t)),
  );
  return activeTaskKeys(tasks);
}

// Completing a task needs its runtime id: the definition key names the modeled
// activity, the id names this instance's token.
export async function waitForTaskId(
  fixture: FixtureAdapter,
  processInstanceId: string,
  definitionKey: string,
): Promise<string> {
  const tasks = await waitForTasks(fixture, processInstanceId, (t) =>
    t.some((task) => task.taskDefinitionKey === definitionKey),
  );
  const match = tasks.find((task) => task.taskDefinitionKey === definitionKey);
  if (match === undefined) {
    throw new Error(
      `no active task '${definitionKey}' in instance ${processInstanceId}`,
    );
  }
  return match.id;
}

export async function activityIdsIncluding(
  fixture: FixtureAdapter,
  processInstanceId: string,
  activityId: string,
): Promise<string[]> {
  const activities = await waitFor(
    () => historicActivities(fixture, processInstanceId),
    (list) => list.some((a) => a.activityId === activityId),
  );
  return activities.map((a) => a.activityId);
}

// The adapter's start carries variables alone. A business key is what a fetch
// can filter a topic by (FetchExternalTasksDto names no process instance), so
// a journey that must lock its own instance's task starts through this.
export async function startWithBusinessKey(
  fixture: FixtureAdapter,
  processDefinitionKey: string,
  businessKey: string,
): Promise<string> {
  const response = await engineSend(
    fixture,
    `/engine-rest/process-definition/key/${encodeURIComponent(processDefinitionKey)}/start`,
    { businessKey },
    `startWithBusinessKey(${processDefinitionKey})`,
  );
  return ((await response.json()) as { id: string }).id;
}

// Setting a variable on a running instance is what wakes a conditional event
// that waits on it.
export async function setProcessVariable(
  fixture: FixtureAdapter,
  processInstanceId: string,
  name: string,
  value: unknown,
): Promise<void> {
  await engineSend(
    fixture,
    `/engine-rest/process-instance/${encodeURIComponent(processInstanceId)}/variables/${encodeURIComponent(name)}`,
    { value },
    `setProcessVariable(${processInstanceId}, ${name})`,
    'PUT',
  );
}

// The one worker id every lock, completion and failure below names: the engine
// hands a locked task back only to the worker holding its lock.
const WORKER_ID = 'e2e-worker';

export interface LockedExternalTask {
  id: string;
  processInstanceId: string;
  priority: number;
  extensionProperties: Record<string, string>;
}

// `includeExtensionProperties` is what puts the task's `operaton:property` map
// on the answer; `priority` comes regardless.
export async function fetchAndLock(
  fixture: FixtureAdapter,
  topicName: string,
  businessKey: string,
): Promise<LockedExternalTask> {
  const locked = await waitFor(
    async () => {
      const response = await engineSend(
        fixture,
        '/engine-rest/external-task/fetchAndLock',
        {
          workerId: WORKER_ID,
          maxTasks: 1,
          topics: [
            {
              topicName,
              businessKey,
              lockDuration: 60_000,
              includeExtensionProperties: true,
            },
          ],
        },
        `fetchAndLock(${topicName})`,
      );
      return (await response.json()) as LockedExternalTask[];
    },
    (tasks) => tasks.length > 0,
  );
  if (locked[0] === undefined) {
    throw new Error(
      `no external task on '${topicName}' for business key ${businessKey}`,
    );
  }
  return locked[0];
}

export async function completeExternalTask(
  fixture: FixtureAdapter,
  taskId: string,
): Promise<void> {
  await engineSend(
    fixture,
    `/engine-rest/external-task/${encodeURIComponent(taskId)}/complete`,
    { workerId: WORKER_ID },
    `completeExternalTask(${taskId})`,
  );
}

export interface ExternalTaskFailure {
  errorMessage: string;
  errorDetails?: string;
  retries: number;
}

// `ExternalTaskEntity.failed` runs the task's error mappings against the
// message before it touches the retries, so a matching message never leaves a
// task behind.
export async function failExternalTask(
  fixture: FixtureAdapter,
  taskId: string,
  failure: ExternalTaskFailure,
): Promise<void> {
  await engineSend(
    fixture,
    `/engine-rest/external-task/${encodeURIComponent(taskId)}/failure`,
    { workerId: WORKER_ID, ...failure },
    `failExternalTask(${taskId})`,
  );
}

export interface ExternalTask {
  id: string;
  topicName: string;
  errorMessage: string | null;
  retries: number | null;
}

export async function externalTasksOf(
  fixture: FixtureAdapter,
  processInstanceId: string,
): Promise<ExternalTask[]> {
  return engineGet<ExternalTask[]>(
    fixture,
    `/engine-rest/external-task?processInstanceId=${encodeURIComponent(processInstanceId)}`,
    `externalTasksOf(${processInstanceId})`,
  );
}

// Returns the raw response: the form service answers a refused submission
// with a non-2xx whose body names the field or value it refused, and that is
// what a caller asserts on.
export async function submitTaskForm(
  fixture: FixtureAdapter,
  taskId: string,
  variables: Record<string, string>,
): Promise<Response> {
  return fetch(
    `${fixture.restBaseUrl()}/engine-rest/task/${encodeURIComponent(taskId)}/submit-form`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        variables: Object.fromEntries(
          Object.entries(variables).map(([key, value]) => [key, { value }]),
        ),
      }),
    },
  );
}

export interface IdentityLink {
  type: string;
  userId: string | null;
  groupId: string | null;
}

// What `operaton:assignee`, `operaton:candidateUsers` and
// `operaton:candidateGroups` resolve to at runtime.
export async function identityLinksOf(
  fixture: FixtureAdapter,
  taskId: string,
): Promise<IdentityLink[]> {
  return engineGet<IdentityLink[]>(
    fixture,
    `/engine-rest/task/${encodeURIComponent(taskId)}/identity-links`,
    `identityLinksOf(${taskId})`,
  );
}

export interface Incident {
  incidentType: string;
  activityId: string;
}

// A failed external task with no retries left is an incident, which is how a
// failure no error mapping caught shows up.
export async function incidentsOf(
  fixture: FixtureAdapter,
  processInstanceId: string,
): Promise<Incident[]> {
  return engineGet<Incident[]>(
    fixture,
    `/engine-rest/incident?processInstanceId=${encodeURIComponent(processInstanceId)}`,
    `incidentsOf(${processInstanceId})`,
  );
}

export async function latestDefinitionId(
  fixture: FixtureAdapter,
  processDefinitionKey: string,
): Promise<string> {
  const definition = await engineGet<{ id: string }>(
    fixture,
    `/engine-rest/process-definition/key/${encodeURIComponent(processDefinitionKey)}`,
    `latestDefinitionId(${processDefinitionKey})`,
  );
  return definition.id;
}

// What the engine offers when a start form is opened: the form key, and for a
// form reference the reference itself.
export async function startFormOf(
  fixture: FixtureAdapter,
  processDefinitionId: string,
): Promise<Record<string, unknown>> {
  return engineGet<Record<string, unknown>>(
    fixture,
    `/engine-rest/process-definition/${encodeURIComponent(processDefinitionId)}/startForm`,
    `startFormOf(${processDefinitionId})`,
  );
}

// Starts through the form service, so the definition's form data decides how
// each submitted field is converted. Returns the new instance's id.
export async function submitStartForm(
  fixture: FixtureAdapter,
  processDefinitionId: string,
  variables: Record<string, string>,
): Promise<string> {
  const response = await engineSend(
    fixture,
    `/engine-rest/process-definition/${encodeURIComponent(processDefinitionId)}/submit-form`,
    {
      variables: Object.fromEntries(
        Object.entries(variables).map(([key, value]) => [key, { value }]),
      ),
    },
    `submitStartForm(${processDefinitionId})`,
  );
  return ((await response.json()) as { id: string }).id;
}

// A fixture for an engine other than the shared one, such as a container
// started with a different configuration. It covers what the REST helpers and
// `startProcess` need; deploy through `deployFiles`.
export function engineAt(restUrl: string): FixtureAdapter {
  const unsupported = (): never => {
    throw new Error('engineAt covers REST helpers and startProcess only');
  };
  return {
    restBaseUrl: () => restUrl,
    deploy: unsupported,
    getActiveTasks: unsupported,
    completeTask: unsupported,
    async startProcess(key, variables = {}) {
      const response = await fetch(
        `${restUrl}/engine-rest/process-definition/key/${key}/start`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            variables: Object.fromEntries(
              Object.entries(variables).map(([name, value]) => [
                name,
                { value },
              ]),
            ),
          }),
        },
      );
      await assertOk(response, `startProcess(${key})`);
      return {
        processInstanceId: ((await response.json()) as { id: string }).id,
      };
    },
  };
}

export interface HistoricGatewayActivity {
  activityType: string;
  activityName: string | null;
}

// Type and name of each gateway activity instance an instance ran, sorted so
// two runs compare as sets.
export async function gatewayActivities(
  fixture: FixtureAdapter,
  processInstanceId: string,
): Promise<string[]> {
  const activities = await engineGet<HistoricGatewayActivity[]>(
    fixture,
    `/engine-rest/history/activity-instance?processInstanceId=${encodeURIComponent(processInstanceId)}`,
    `gatewayActivities(${processInstanceId})`,
  );
  return activities
    .filter((a) => a.activityType.endsWith('Gateway'))
    .map((a) => `${a.activityType}:${a.activityName ?? ''}`)
    .sort();
}

// The definition the engine holds for a key, which is where a process's
// effective history time to live is read.
export async function definitionByKey(
  fixture: FixtureAdapter,
  key: string,
): Promise<{ id: string; historyTimeToLive: number | null }> {
  return engineGet(
    fixture,
    `/engine-rest/process-definition/key/${encodeURIComponent(key)}`,
    `definitionByKey(${key})`,
  );
}

// Evaluates the conditional start events of one deployed definition against
// the given variables and returns the ids of the instances it started. Naming
// the definition keeps a condition on another file's process from starting.
export async function evaluateStartConditions(
  fixture: FixtureAdapter,
  processDefinitionId: string,
  variables: Record<string, unknown>,
): Promise<string[]> {
  const response = await engineSend(
    fixture,
    '/engine-rest/condition',
    {
      processDefinitionId,
      variables: Object.fromEntries(
        Object.entries(variables).map(([name, value]) => [name, { value }]),
      ),
    },
    `evaluateStartConditions(${processDefinitionId})`,
  );
  return ((await response.json()) as { id: string }[]).map((i) => i.id);
}

export interface TaskScope {
  ownScope: boolean;
  variables: Record<string, unknown>;
}

// A task runs in a scope execution of its own when something declares a
// variable on it; otherwise it hangs on the process instance's execution.
// The variables are every one the task sees: a declared property's value is
// written with `setVariable`, which stops at the outermost scope when no
// scope holds the name yet, so it is not local to the task's execution.
export async function taskScope(
  fixture: FixtureAdapter,
  taskId: string,
): Promise<TaskScope> {
  const task = await engineGet<{
    executionId: string;
    processInstanceId: string;
  }>(
    fixture,
    `/engine-rest/task/${encodeURIComponent(taskId)}`,
    `taskScope(${taskId})`,
  );
  const variables = await engineGet<Record<string, { value: unknown }>>(
    fixture,
    `/engine-rest/task/${encodeURIComponent(taskId)}/variables`,
    `taskScope(${taskId}) variables`,
  );
  return {
    ownScope: task.executionId !== task.processInstanceId,
    variables: Object.fromEntries(
      Object.entries(variables).map(([name, { value }]) => [name, value]),
    ),
  };
}

// A start the engine may refuse: the adapter's `startProcess` throws before
// the status can be read, and a run that fails before its first wait state
// answers the start call with an error and leaves no instance behind.
export async function attemptStart(
  fixture: FixtureAdapter,
  processDefinitionKey: string,
  variables: Record<string, unknown>,
): Promise<{ status: number; body: string }> {
  const response = await fetch(
    `${fixture.restBaseUrl()}/engine-rest/process-definition/key/${encodeURIComponent(processDefinitionKey)}/start`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        variables: Object.fromEntries(
          Object.entries(variables).map(([name, value]) => [name, { value }]),
        ),
      }),
    },
  );
  return { status: response.status, body: await response.text() };
}
