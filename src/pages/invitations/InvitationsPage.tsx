import { Alert, Badge, Button, CopyButton, Group, Paper, Stack, Text, TextInput, Title } from '@mantine/core';
import { useCallback, useState } from 'react';
import { Link } from 'react-router';
import { accountRequest } from '../../api';
import { useRequest } from '../../hooks/useRequest';

const labels = { active: 'Действует', used: 'Использовано', expired: 'Истекло', revoked: 'Отозвано' };
const expires = new Intl.DateTimeFormat('ru', { dateStyle: 'medium', timeStyle: 'short' });

type Invitation = { id: string; status: keyof typeof labels; expiresAt: number };

export function InvitationsPage() {
  const [revision, setRevision] = useState(0);
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState<string>();
  const request = useRequest(useCallback(async (signal) => {
    const data = await accountRequest('invite-list', {}, signal) as { invites?: Invitation[] } | null;
    if (!Array.isArray(data?.invites)) throw new Error('Invalid invitation list');
    return data.invites;
  }, [revision]));

  async function change(id?: string) {
    if (pending) return;
    setPending(true);
    setError(undefined);
    try {
      if (id) {
        await accountRequest('invite-revoke', { id });
        setConfirm(undefined);
      } else {
        const data = await accountRequest('invite-create') as { code?: unknown } | null;
        if (typeof data?.code !== 'string' || !/^[a-f0-9]{64}$/.test(data.code)) throw new Error('Не удалось получить ссылку.');
        setUrl(`${location.origin}/#/register?invite=${data.code}`);
      }
      setRevision(value => value + 1);
    } catch (failure) {
      setError(failure instanceof Error && !(failure instanceof TypeError)
        ? failure.message : 'Не удалось связаться с сервером.');
    } finally {
      setPending(false);
    }
  }

  return (
    <Stack maw={640} gap="lg">
      <Button component={Link} to="/profile" variant="subtle" w="fit-content">← В профиль</Button>
      <Title order={1}>Приглашения</Title>
      {error && <Alert role="alert" color="red">{error}</Alert>}
      {url && (
        <Paper withBorder p="md">
          <Stack gap="sm">
            <Title order={2} size="h4">Приглашение создано</Title>
            <Text size="sm">Ссылка действует 24 часа и используется один раз. Скопируйте её сейчас и отправьте лично: повторно она не отобразится.</Text>
            <TextInput label="Ссылка для регистрации" value={url} readOnly onFocus={event => event.currentTarget.select()} />
            <Group>
              <CopyButton value={url}>{({ copied, copy }) => (
                <Button mih={44} variant="light" onClick={copy}>{copied ? 'Скопировано' : 'Скопировать ссылку'}</Button>
              )}</CopyButton>
              <Button mih={44} variant="default" onClick={() => setUrl(undefined)}>Скрыть ссылку</Button>
            </Group>
          </Stack>
        </Paper>
      )}
      {request.status === 'loading' ? <Text role="status">Загружаем приглашения…</Text> : request.status === 'error' ? (
        <Stack align="flex-start">
          <Alert role="alert">Список недоступен. Проверьте подключение и права аккаунта.</Alert>
          <Button variant="default" onClick={() => setRevision(value => value + 1)}>Повторить</Button>
        </Stack>
      ) : (
        <>
          <Group>
            <Button variant="light" mih={44} disabled={pending || !!url} onClick={() => void change()}>
              Создать приглашение
            </Button>
            <Button variant="default" mih={44} disabled={pending} onClick={() => {
              setError(undefined);
              setRevision(value => value + 1);
            }}>Обновить список</Button>
          </Group>
          {request.data.length === 0 && <Text c="dimmed">Приглашений пока нет.</Text>}
          {request.data.map(invite => (
            <Paper key={invite.id} withBorder p="md">
              <Group justify="space-between" align="center">
                <Stack gap={4}>
                  <Text fw={700}>Приглашение …{invite.id.slice(-6)}</Text>
                  <Text size="sm" c="dimmed">До {expires.format(invite.expiresAt * 1000)}</Text>
                </Stack>
                <Badge variant="light" color={invite.status === 'active' ? 'green' : 'gray'}>{labels[invite.status]}</Badge>
                {invite.status === 'active' && (confirm === invite.id ? (
                  <Group gap="xs">
                    <Button mih={44} color="red" variant="light" disabled={pending} onClick={() => void change(invite.id)}>Подтвердить отзыв</Button>
                    <Button mih={44} variant="default" disabled={pending} onClick={() => setConfirm(undefined)}>Отмена</Button>
                  </Group>
                ) : <Button mih={44} variant="default" disabled={pending} onClick={() => setConfirm(invite.id)}>Отозвать</Button>)}
              </Group>
            </Paper>
          ))}
        </>
      )}
    </Stack>
  );
}
