import { usePosCartStore } from './pos-cart.store';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { AuthTokenResponseDto, AuthUserDto } from '@shared/api-contracts';

export interface SetSessionOptions {
  preserveEpoch?: boolean;
  expectedEpoch?: number;
}

export interface AuthState {
  accessToken: string | null;
  refreshToken: string | null;
  user: AuthUserDto | null;
  sessionEpoch: number;
  outletId: string | null;
  workspaceEpoch: number;
  selectOutlet: (id: string | null) => void;
  setSession: (
    payload:
      | AuthTokenResponseDto
      | { accessToken: string; refreshToken: string; user: AuthUserDto },
    options?: SetSessionOptions,
  ) => void;
  clearSession: (expectedEpoch?: number) => void;
  updateUser: (user: AuthUserDto | Partial<AuthUserDto>) => void;
}

// Discard legacy persistent tokens when upgrading to tab-scoped sessions.
if (typeof window !== 'undefined') window.localStorage.removeItem('rhs_auth_session');

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      accessToken: null,
      refreshToken: null,
      user: null,
      sessionEpoch: 0,
      outletId: null,
      workspaceEpoch: 0,

      selectOutlet: (outletId) => {
        if (get().outletId === outletId) return;
        usePosCartStore.getState().clearCart();
        set((state) => ({ outletId, workspaceEpoch: state.workspaceEpoch + 1 }));
      },

      setSession: (payload, options) => {
        const current = get();
        if (options?.expectedEpoch !== undefined && current.sessionEpoch !== options.expectedEpoch) {
          return;
        }
        if (!options?.preserveEpoch && current.user?.id !== payload.user.id) {
          usePosCartStore.getState().clearCart();
        }
        set({
          accessToken: payload.accessToken,
          refreshToken: payload.refreshToken,
          user: payload.user,
          outletId: current.user?.id === payload.user.id ? current.outletId : null,
          sessionEpoch: options?.preserveEpoch ? current.sessionEpoch : current.sessionEpoch + 1,
        });
      },

      clearSession: (expectedEpoch) => {
        const current = get();
        if (expectedEpoch !== undefined && current.sessionEpoch !== expectedEpoch) {
          return;
        }
        usePosCartStore.getState().clearCart();
        set({
          accessToken: null,
          refreshToken: null,
          user: null,
          outletId: null,
          workspaceEpoch: current.workspaceEpoch + 1,
          sessionEpoch: current.sessionEpoch + 1,
        });
      },

      updateUser: (partialOrFullUser) =>
        set((state) => ({
          user: state.user ? { ...state.user, ...partialOrFullUser } : null,
        })),
    }),
    {
      name: 'rhs_auth_session',
      storage: createJSONStorage(() => sessionStorage),
      partialize: (state) => ({
        accessToken: state.accessToken,
        refreshToken: state.refreshToken,
        user: state.user,
        outletId: state.outletId,
      }),
    },
  ),
);
