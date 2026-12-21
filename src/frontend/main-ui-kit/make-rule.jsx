import React, { useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Checkbox,
  CodeBlock,
  Inline,
  List,
  ListItem,
  LoadingButton,
  Modal,
  ModalBody,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  SectionMessage,
  Stack,
  Strong,
  Text,
  TextArea,
  useProductContext,
  xcss,
} from '@forge/react';
import { invoke, view } from '@forge/bridge';

/**
 * "Make this a rule": the menu item that appears when text is selected on a page.
 *
 * Flow: the AI proposes a query -> Jira validates it -> a human reads it, can edit it,
 * sees how many issues break the rule today -> approves. Only then is it saved and scheduled.
 */

/**
 * The whole screen lives in a real modal. The host popup that Confluence gives a context-menu app
 * keeps the height it had on first render, so content that appears later (the AI's answer and the
 * dry run) spilled out below it. A modal sizes itself to its content and scrolls when it is tall.
 */
/**
 * A modal with no footer gives its body no space below, so the last element (a button or the green
 * "Rule saved" message) touched the bottom edge. This puts the room back.
 */
const bodyStyle = xcss({ paddingBlockEnd: 'space.300' });

const inModal = (content) => (
  <ModalTransition>
    <Modal onClose={() => view.close()}>
      <ModalHeader>
        <ModalTitle>Make this a rule</ModalTitle>
      </ModalHeader>
      <ModalBody>
        <Box xcss={bodyStyle}>{content}</Box>
      </ModalBody>
    </Modal>
  </ModalTransition>
);

const countText = (test) => `${test.count}${test.truncated ? '+' : ''}`;

const App = () => {
  const context = useProductContext();
  const sentence = (context?.extension?.selectedText ?? '').replace(/\s+/g, ' ').trim();
  const pageId = context?.extension?.content?.id;

  const [busy, setBusy] = useState(null); // 'compile' | 'test' | 'approve' | null
  const [error, setError] = useState(null);
  const [draft, setDraft] = useState(null); // what the AI proposed
  const [jql, setJql] = useState(''); // the (possibly edited) query
  const [test, setTest] = useState(null); // latest dry run, with the query it was run for
  const [saved, setSaved] = useState(null);
  const [checkedGuesses, setCheckedGuesses] = useState(false); // person confirmed they read the AI's guesses

  // Run an async step, show its error instead of hiding it.
  const step = async (name, work) => {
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

  const compile = () =>
    step('compile', async () => {
      const res = await invoke('compile', { sentence });
      if (!res.ok) return setError(res.error);
      setDraft(res);
      setCheckedGuesses(false);
      setJql(res.jql ?? '');
      setTest(res.valid ? { ...res, jql: res.jql } : { valid: false, errors: res.errors ?? [], jql: res.jql });
      return undefined;
    });

  const testQuery = () =>
    step('test', async () => {
      const res = await invoke('testJql', { jql });
      if (!res.ok) return setError(res.error);
      setTest({ ...res, jql });
      return undefined;
    });

  const approve = () =>
    step('approve', async () => {
      const res = await invoke('approveRule', {
        pageId,
        sentence,
        jql,
        explanation: draft?.explanation,
        assumptions: draft?.assumptions,
        acknowledged: checkedGuesses,
      });
      if (!res.ok) return setError(res.error);
      setSaved(res);
      return undefined;
    });

  if (!sentence) {
    return inModal(<Text>Select a sentence on the page first, then choose this menu item again.</Text>);
  }

  if (saved) {
    return inModal(
      <Stack space="space.200">
        <SectionMessage appearance="success" title={saved.updatedExisting ? 'Rule updated' : 'Rule saved'}>
          <Text>
            Status right now: {saved.rule.display.label}. It is re-checked every 5 minutes. Add the Plumbline macro to the page (type /Plumbline) to see it there.
          </Text>
        </SectionMessage>
      </Stack>,
    );
  }

  const testedCurrentQuery = test && test.jql === jql;
  const hasGuesses = (draft?.assumptions?.length ?? 0) > 0;
  // When the AI guessed, a person must confirm they checked the guesses. A wrong guess gives a wrong badge.
  const canApprove = testedCurrentQuery && test.valid && !busy && (!hasGuesses || checkedGuesses);

  return inModal(
    <Stack space="space.200">
      <Text>
        <Strong>Policy sentence</Strong>
      </Text>
      <CodeBlock text={sentence} language="text" />

      {error ? (
        <SectionMessage appearance="error" title="Something went wrong">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}

      {!draft ? (
        <LoadingButton appearance="primary" isLoading={busy === 'compile'} onClick={compile}>
          Write the test with AI
        </LoadingButton>
      ) : (
        <Stack space="space.200">
          <Text>
            <Strong>Proposed test.</Strong> This query finds issues that break the rule.
          </Text>
          {draft.explanation ? <Text>{draft.explanation}</Text> : null}

          {draft.kind === 'claim' ? (
            <SectionMessage appearance="information" title={`This sentence is a claim about ${draft.claimKeys.join(', ')}`}>
              <Text>The test fails when Jira no longer agrees with the sentence. Jira says right now:</Text>
              <List>
                {draft.claimStates.map((issue) => (
                  <ListItem key={issue.key}>
                    {issue.key} is {issue.status}
                    {issue.fixVersions.length > 0 ? `, fix version ${issue.fixVersions.join(', ')}` : ', no fix version'}. {issue.summary}
                  </ListItem>
                ))}
              </List>
            </SectionMessage>
          ) : null}
          {draft.ignoredKeys?.length > 0 ? (
            <Text>Ignored because Jira has no such issue: {draft.ignoredKeys.join(', ')}.</Text>
          ) : null}

          {draft.assumptions?.length > 0 ? (
            <SectionMessage appearance="warning" title="The AI made guesses. Check them.">
              <List>
                {draft.assumptions.map((item) => (
                  <ListItem key={item}>{item}</ListItem>
                ))}
              </List>
            </SectionMessage>
          ) : null}

          {!draft.expressible ? (
            <SectionMessage appearance="warning" title="This sentence cannot be tested with a Jira query">
              <Text>You can still write a query by hand below.</Text>
            </SectionMessage>
          ) : null}

          <TextArea value={jql} onChange={(event) => setJql(event.target.value)} />

          <Inline space="space.100">
            <LoadingButton isLoading={busy === 'test'} onClick={testQuery}>
              Test this query
            </LoadingButton>
            <Button onClick={compile} isDisabled={Boolean(busy)}>
              Ask the AI again
            </Button>
          </Inline>

          {test && !testedCurrentQuery ? <Text>You changed the query. Test it again before approving.</Text> : null}

          {testedCurrentQuery && test.valid ? (
            <SectionMessage
              appearance={test.count > 0 ? 'information' : 'success'}
              title={
                draft.kind === 'claim'
                  ? test.count > 0
                    ? 'Jira disagrees with this sentence right now'
                    : 'Jira agrees with this sentence right now'
                  : test.count > 0
                    ? `${countText(test)} issues break this rule right now`
                    : 'No issue breaks this rule right now'
              }
            >
              {test.sample?.length > 0 ? (
                <List>
                  {test.sample.map((issue) => (
                    <ListItem key={issue.key}>
                      {issue.key}: {issue.summary}
                    </ListItem>
                  ))}
                </List>
              ) : (
                <Text>The badge will start as {draft.kind === 'claim' ? 'Claim holds' : 'Passing'}.</Text>
              )}
            </SectionMessage>
          ) : null}

          {testedCurrentQuery && !test.valid ? (
            <SectionMessage appearance="error" title="Jira rejected this query">
              <List>
                {(test.errors ?? []).map((item) => (
                  <ListItem key={item}>{item}</ListItem>
                ))}
              </List>
            </SectionMessage>
          ) : null}

          {hasGuesses ? (
            <Checkbox
              label="I checked the AI's guesses and the query above, and they match what the sentence means"
              isChecked={checkedGuesses}
              onChange={(event) => setCheckedGuesses(event.target.checked)}
            />
          ) : null}

          <LoadingButton appearance="primary" isDisabled={!canApprove} isLoading={busy === 'approve'} onClick={approve}>
            Approve and start monitoring
          </LoadingButton>
        </Stack>
      )}
    </Stack>,
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
