import { Alert, Avatar, Badge, Button, Group, Paper, Stack, Text, Title } from '@mantine/core';
import { useCallback } from 'react';
import { Link, useParams } from 'react-router';
import { readApi } from '../../api';
import { useRequest } from '../../hooks/useRequest';
import { positiveParam } from '../../routes/catalogFilters';
import { AccountSettings } from './AccountSettings';
import styles from './ProfilePage.module.css';

interface Profile {
  id: number;
  nickname: string;
  avatar: string | null;
  tester: boolean;
}

export function ProfilePage({ onLogout }: { onLogout: () => void }) {
  const { id } = useParams<'id'>();
  const own = id === undefined;
  const profileId = positiveParam(id);
  const load = useCallback((signal: AbortSignal) => own
    ? readApi<Profile>('/api/session', signal)
    : readApi<Profile>(`/api/profiles/${profileId}`, signal, null), [own, profileId]);
  const request = useRequest(own || profileId ? load : null);

  if (!own && !profileId) return <Text role="status">Профиль не найден.</Text>;
  if (request.status === 'loading') return <Text role="status">Загружаем профиль…</Text>;
  if (request.status === 'error') return <Alert title="Не удалось загрузить профиль" role="alert">Обновите страницу и попробуйте ещё раз.</Alert>;
  if (!request.data) return <Text role="status">Профиль не найден.</Text>;

  const { id: accountId, nickname, avatar, tester } = request.data;
  return (
    <Stack align="flex-start" gap="lg" className={styles.profilePage}>
      <Paper withBorder radius="xl" p="lg" component="section" className={styles.identity}>
        <Group justify="space-between" wrap="wrap" gap="lg">
          <Group wrap="nowrap" gap="md">
            <Avatar className={styles.avatar} src={avatar} alt="" size={76} imageProps={{ referrerPolicy: 'no-referrer' }} />
            <Stack gap={4}>
              <Text className={styles.eyebrow}>ПРОФИЛЬ</Text>
              <Title order={1} className={styles.nickname}>{nickname}</Title>
              {tester && <Badge variant="light" w="fit-content">Тестировщик</Badge>}
            </Stack>
          </Group>
          {own && (
            <Group gap="xs">
              <Button component={Link} to={`/profile/${accountId}`} variant="light">Ссылка на профиль</Button>
              <Button onClick={onLogout} variant="default">Выйти</Button>
            </Group>
          )}
        </Group>
      </Paper>
      {own && (
        <Paper withBorder radius="xl" p="lg" component="section" className={styles.settings}>
          <AccountSettings />
        </Paper>
      )}
    </Stack>
  );
}
