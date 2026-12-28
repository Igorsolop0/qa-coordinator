import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';

export function useInvitations() {
  const client = useQueryClient();
  const reload = () => client.invalidateQueries({ queryKey: ['invitations'] });
  const list = useQuery({ queryKey: ['invitations'], queryFn: () => api.get('/api/invitations') });
  const sending = useMutation({ mutationFn: (emails: string[]) => api.post('/api/invitations', { emails }), onSuccess: reload });
  const cancelling = useMutation({ mutationFn: (id: number) => api.delete(`/api/invitations/${id}`), onSuccess: reload });

  return {
    pending: list.data ?? [],
    isLoading: list.isLoading,
    isError: list.isError,
    send: sending.mutateAsync,
    cancel: cancelling.mutateAsync,
  };
}
