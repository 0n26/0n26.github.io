import { Alert, Anchor, Button, Stack, TextInput } from '@mantine/core';
import { useState } from 'react';
import type { SubmitEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { beginLogin } from '../api';

type AccountMode = 'login' | 'register';

const labels = { login: 'Войти через Discord', register: 'Продолжить через Discord' };

export function AccountForm({ mode }: { mode: AccountMode }) {
  const [params] = useSearchParams();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const fields = new FormData(event.currentTarget);
    setPending(true);
    setError(undefined);
    try {
      await beginLogin(mode, mode === 'register' ? {
        invite: String(fields.get('invite') ?? '').trim(), nickname: String(fields.get('nickname') ?? ''),
      } : undefined);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Не удалось открыть Discord.');
      setPending(false);
    }
  }

  return (
    <form onSubmit={event => void submit(event)}>
      <Stack gap="sm">
        {error && <Alert role="alert" color="red">{error}</Alert>}
        {mode === 'register' && (
          <>
            <TextInput label="Код приглашения" name="invite" required pattern="[a-f0-9]{64}" maxLength={64}
              defaultValue={params.get('invite') ?? ''} spellCheck={false} autoComplete="off" />
            <TextInput label="Имя в профиле" name="nickname" required maxLength={128} autoComplete="nickname" />
          </>
        )}
        <Button type="submit" mih={44} loading={pending} variant="light">{labels[mode]}</Button>
        {mode === 'login' ? (
          <Anchor component={Link} to="/register" size="sm">У меня есть приглашение</Anchor>
        ) : <Anchor component={Link} to="/" size="sm">Ко входу</Anchor>}
      </Stack>
    </form>
  );
}
