import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  CodeBlock,
  DynamicTable,
  Inline,
  Link,
  List,
  ListItem,
  LoadingButton,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
  User,
  useProductContext,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

/**
 * The Stilltrue macro: shows every rule that came from this page, with a pass/fail badge,
 * the issues that break it, and the evidence ledger.
 */

const cardStyle = xcss({
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius',
  padding: 'space.200',
});

const formatTime = (iso) => (iso ? new Date(iso).toLocaleString() : 'never');

const LEDGER_HEAD = {
  cells: ['When', 'Result', 'Violations', 'Sentence', 'Trigger'].map((label) => ({ key: label, content: label })),
};

const resultLabel = (run) => {
  if (run.result === 'error') return `Error: ${run.error ?? 'unknown'}`;
  if (run.result === 'fail') return 'Failing';
  return 'Passing';
};

// Colour of a status lozenge by Jira's status category.
const categoryAppearance = (category) => ({ Done: 'success', 'In Progress': 'inprogress', 'To Do': 'default' })[category] ?? 'default';

const sentenceLabel = (state) =>
  ({ ok: 'Unchanged', changed: 'Changed', 'page-missing': 'Page deleted', unknown: 'Unknown' })[state] ?? 'Unknown';

/** One rule. It keeps its own small bits of state and reports changes upward. */
const RuleCard = ({ rule, onChange, onDelete }) => {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [showJql, setShowJql] = useState(false);
  const [runs, setRuns] = useState(null); // null = ledger closed
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Run an action, show a failure instead of hiding it.
  const act = async (name, work) => {
    setBusy(name);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(String(err?.message ?? err));
    } finally {
      setBusy(null);
    }
  };

  const loadRuns = async () => {
    const res = await invoke('listRuns', { ruleId: rule.id, limit: 20 });
    if (!res.ok) throw new Error(res.error);
    setRuns(res.runs);
  };

  const recheck = () =>
    act('recheck', async () => {
      const res = await invoke('recheck', { ruleId: rule.id });
      if (!res.ok) return setError(res.error);
      onChange(res.rule);
      if (runs) await loadRuns();
      return undefined;
    });

  const togglePause = () =>
    act('pause', async () => {
      const res = await invoke('setRuleStatus', { ruleId: rule.id, status: rule.status === 'paused' ? 'active' : 'paused' });
      if (!res.ok) return setError(res.error);
      onChange(res.rule);
      return undefined;
    });

  const remove = () =>
    act('delete', async () => {
      const res = await invoke('deleteRule', { ruleId: rule.id });
      if (!res.ok) return setError(res.error);
      onDelete(rule.id);
      return undefined;
    });

  const toggleEvidence = () => act('evidence', async () => (runs ? setRuns(null) : loadRuns()));

  const last = rule.lastRun;
  const violators = last?.result === 'fail' ? last.sample : [];
  // For claim rules the violators are the issues the page is wrong about. They are marked inline
  // in the "What Jira says now" list, so they do not need a second list.
  const disagreeing = new Set(rule.kind === 'claim' ? violators.map((issue) => issue.key) : []);

  return (
    <Box xcss={cardStyle}>
      <Stack space="space.150">
        <Inline space="space.100" alignBlock="center">
          <Lozenge appearance={rule.display.appearance} isBold>
            {rule.display.label}
          </Lozenge>
          {rule.textState === 'changed' ? <Lozenge appearance="moved">Sentence changed</Lozenge> : null}
          {rule.textState === 'page-missing' ? <Lozenge appearance="moved">Page deleted</Lozenge> : null}
        </Inline>

        <Text>
          <Strong>{rule.sentence}</Strong>
        </Text>

        {rule.warning ? (
          <SectionMessage appearance="warning">
            <Text>{rule.warning}</Text>
          </SectionMessage>
        ) : null}

        {last?.result === 'error' ? (
          <SectionMessage appearance="error" title="The last check could not run">
            <Text>{last.error}</Text>
          </SectionMessage>
        ) : null}

        {rule.kind === 'claim' && last?.claimStates?.length > 0 ? (
          <Stack space="space.050">
            <Text>
              <Strong>What Jira says now</Strong>
            </Text>
            {last.claimStates.map((issue) => (
              <Inline key={issue.key} space="space.100" alignBlock="center">
                <Link href={`/browse/${issue.key}`} openNewTab>
                  {issue.key}
                </Link>
                <Lozenge appearance={categoryAppearance(issue.statusCategory)}>{issue.status}</Lozenge>
                {disagreeing.has(issue.key) ? <Lozenge appearance="removed">page is wrong</Lozenge> : null}
                <Text>
                  {issue.fixVersions.length > 0 ? `fix version ${issue.fixVersions.join(', ')}` : 'no fix version'}. {issue.summary}
                </Text>
              </Inline>
            ))}
          </Stack>
        ) : null}

        {/* Mirror Shield: issues this viewer may not open are counted, never named. */}
        {rule.shield?.unavailable ? (
          <Lozenge appearance="moved">Issue details hidden: Stilltrue could not confirm your Jira permissions.</Lozenge>
        ) : rule.shield?.hidden > 0 ? (
          <Lozenge appearance="moved">
            {`${rule.shield.hidden}${rule.shield.hiddenAtLeast ? '+' : ''} restricted ${rule.kind === 'claim' ? 'issue' : 'violation'}${rule.shield.hidden === 1 ? '' : 's'} hidden. Your Jira permissions do not grant access.`}
          </Lozenge>
        ) : null}

        {rule.shield?.changed ? (
          <Lozenge appearance="moved">Jira changed since the last check. The issue list refreshes on the next run.</Lozenge>
        ) : null}

        {last?.missingKeys?.length > 0 ? (
          <SectionMessage appearance="warning" title="The page mentions issues Jira cannot find">
            <Text>{last.missingKeys.join(', ')} (deleted, moved, or not visible to the app).</Text>
          </SectionMessage>
        ) : null}

        {violators.length > 0 && rule.kind !== 'claim' ? (
          <Stack space="space.050">
            <Text>
              <Strong>Issues that break this rule</Strong>
              {last.count > violators.length ? ` (showing ${violators.length} of ${last.count}${last.truncated ? '+' : ''})` : ''}
            </Text>
            <List>
              {violators.slice(0, 10).map((issue) => (
                <ListItem key={issue.key}>
                  <Link href={`/browse/${issue.key}`} openNewTab>
                    {issue.key}
                  </Link>{' '}
                  {issue.summary}
                </ListItem>
              ))}
            </List>
            {/* The ledger only stores counts. The full list is one click away in Jira's own search. */}
            <Link href={`/issues/?jql=${encodeURIComponent(rule.jql)}`} openNewTab>
              {last.count > 10 ? `Open all ${last.count}${last.truncated ? '+' : ''} issues in Jira` : 'Open these issues in Jira'}
            </Link>
          </Stack>
        ) : null}

        <Stack space="space.050">
          <Text>
            Last checked {formatTime(last?.at)}. Sentence fingerprint {rule.textHash}.
          </Text>
          <Inline space="space.100" alignBlock="center">
            <Text>Approved by</Text>
            {rule.approvedBy ? <User accountId={rule.approvedBy} /> : <Text>unknown</Text>}
          </Inline>
        </Stack>

        {error ? (
          <SectionMessage appearance="error">
            <Text>{error}</Text>
          </SectionMessage>
        ) : null}

        <Inline space="space.100">
          <LoadingButton isLoading={busy === 'recheck'} onClick={recheck}>
            Re-check now
          </LoadingButton>
          <Button onClick={() => setShowJql(!showJql)}>{showJql ? 'Hide query' : 'Show query'}</Button>
          <LoadingButton isLoading={busy === 'evidence'} onClick={toggleEvidence}>
            {runs ? 'Hide evidence' : 'Evidence'}
          </LoadingButton>
          <LoadingButton isLoading={busy === 'pause'} onClick={togglePause}>
            {rule.status === 'paused' ? 'Resume' : 'Pause'}
          </LoadingButton>
          {confirmDelete ? (
            <LoadingButton appearance="danger" isLoading={busy === 'delete'} onClick={remove}>
              Yes, delete the rule and its evidence
            </LoadingButton>
          ) : (
            <Button onClick={() => setConfirmDelete(true)}>Delete</Button>
          )}
        </Inline>

        {showJql ? <CodeBlock text={rule.jql} language="text" /> : null}
        {showJql && rule.assumptions.length > 0 ? (
          <Stack space="space.050">
            <Text>The AI made these assumptions when it wrote the query:</Text>
            <List>
              {rule.assumptions.map((item) => (
                <ListItem key={item}>{item}</ListItem>
              ))}
            </List>
          </Stack>
        ) : null}

        {runs ? (
          runs.length === 0 ? (
            <Text>No ledger entries yet.</Text>
          ) : (
            <DynamicTable
              head={LEDGER_HEAD}
              rows={runs.map((run) => ({
                key: run.at,
                cells: [
                  { key: 'when', content: formatTime(run.at) },
                  { key: 'result', content: resultLabel(run) },
                  { key: 'count', content: run.count === null ? '-' : `${run.count}${run.truncated ? '+' : ''}` },
                  { key: 'sentence', content: `${sentenceLabel(run.textState)} (${run.textHash})` },
                  { key: 'trigger', content: run.trigger },
                ],
              }))}
            />
          )
        ) : null}
      </Stack>
    </Box>
  );
};

// "5 promises: 2 tested, 1 partly, 1 judgment, 1 untested", then the sentences nobody tests.
const CoverageBlock = ({ coverage }) => {
  if (!coverage) return null;
  if (coverage.state !== 'ok') return <Text>Coverage is unavailable right now. Stilltrue could not read the page.</Text>;
  const total = coverage.tested + coverage.partly_tested + coverage.judgment + coverage.untested;
  if (total === 0) return null;
  return (
    <Stack space="space.100">
      <Text>
        {`${total} ${total === 1 ? 'promise' : 'promises'}: ${coverage.tested} tested, ${coverage.partly_tested} partly, ${coverage.judgment} judgment, ${coverage.untested} untested${coverage.truncated ? ' (long page, only the first part was read)' : ''}`}
      </Text>
      {coverage.untested_sentences.length > 0 ? (
        <SectionMessage appearance="warning" title="Untested: nothing checks these promises">
          <Stack space="space.050">
            {coverage.untested_sentences.map((sentence) => (
              <Text key={sentence}>{sentence}</Text>
            ))}
          </Stack>
        </SectionMessage>
      ) : null}
      {coverage.partly_tested_sentences.length > 0 ? (
        <SectionMessage appearance="information" title="Partly tested: a rule covers only part of these">
          <Stack space="space.050">
            {coverage.partly_tested_sentences.map((item) => (
              <Text key={item.sentence}>{`${item.sentence} (${item.covered_percent}% covered)`}</Text>
            ))}
          </Stack>
        </SectionMessage>
      ) : null}
    </Stack>
  );
};

const App = () => {
  const context = useProductContext();
  const pageId = context?.extension?.content?.id;

  const [rules, setRules] = useState(null); // null = loading
  const [error, setError] = useState(null);
  const [stats, setStats] = useState(null); // { checks } for the whole site
  const [pageDates, setPageDates] = useState(null); // { editedAt, verifiedAt }
  const [coverage, setCoverage] = useState(null); // truth coverage of the page

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await invoke('listPageRules', { pageId });
      if (!res.ok) setError(res.error);
      else {
        setRules(res.rules);
        setStats(res.stats ?? null);
        setPageDates(res.page ?? null);
        setCoverage(res.coverage ?? null);
      }
    } catch (err) {
      setError(String(err?.message ?? err));
    }
  }, [pageId]);

  useEffect(() => {
    if (pageId) load();
  }, [pageId, load]);

  if (!pageId) {
    // Without a page id we cannot know which rules to show. Say so.
    return (
      <SectionMessage appearance="warning" title="Stilltrue could not read the page id">
        <Text>Publish the page and reload it.</Text>
      </SectionMessage>
    );
  }
  if (error) {
    return (
      <SectionMessage appearance="error" title="Stilltrue could not load the rules">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }
  if (rules === null) return <Spinner label="Loading rules" />;

  const replace = (updated) => setRules(rules.map((rule) => (rule.id === updated.id ? updated : rule)));
  const drop = (ruleId) => setRules(rules.filter((rule) => rule.id !== ruleId));

  return (
    <Stack space="space.200">
      {/* Zero-Burn Counter: every check is plain JQL, so none uses Rovo credits or Automation steps. */}
      {rules.length > 0 && pageDates ? (
        <Text>
          {`Last edited ${pageDates.editedAt ? formatTime(pageDates.editedAt) : 'unknown'} | Last verified ${pageDates.verifiedAt ? formatTime(pageDates.verifiedAt) : 'not yet'}`}
        </Text>
      ) : null}
      <CoverageBlock coverage={coverage} />
      {stats ? <Text>{`${stats.checks} checks run | 0 Rovo credits per check | 0 Automation steps`}</Text> : null}
      {rules.length === 0 ? (
        <SectionMessage appearance="information" title="No policy tests on this page yet">
          <Text>Select a sentence that states a rule, open the ... menu, choose Apps, then Make this a rule.</Text>
        </SectionMessage>
      ) : (
        rules.map((rule) => <RuleCard key={rule.id} rule={rule} onChange={replace} onDelete={drop} />)
      )}
      <Inline>
        <Button onClick={load}>Refresh</Button>
      </Inline>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
