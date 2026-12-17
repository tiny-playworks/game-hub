import { useRef, useState } from 'react';
import { LogOut } from 'lucide-react';
import { useLocale } from '@/contexts/LocaleContext';
import { withdrawFromMatch, leaveRoomSeat } from '@/lib/household/api';
import type { RoomSummary } from '../../../shared/contracts/room';

export function LeaveTable({
  room,
  onExit,
  onKeep,
  disabled,
  label,
}: {
  room: RoomSummary;
  onExit: () => void;
  onKeep?: () => void;
  disabled?: boolean;
  label?: string;
}) {
  const { locale } = useLocale();
  const zh = locale === 'zh';
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const waiting = room.status === 'waiting';
  const locked = room.cup && (!waiting || room.cup.completedMatches > 0);
  const last = room.humanCount === 1;
  const action = waiting
    ? zh
      ? '离座并返回大厅'
      : 'Release seat'
    : zh
      ? '退出本场'
      : 'Withdraw';
  const warning = locked
    ? zh
      ? '家庭杯已锁定参赛名单，只能暂离。'
      : 'Cup seats are locked. You can return later.'
    : waiting
      ? last
        ? zh
          ? '你是最后一名真人，离座将关闭房间。'
          : 'Leaving closes this empty room.'
        : zh
          ? '离座会腾出你的位置。房主离座后，房主身份自动移交。'
          : 'Your seat will be released. Hosting passes to a remaining player.'
      : last
        ? zh
          ? '你是最后一名真人。退出将结束本场，不结算奖励，无法恢复。'
          : 'As the last player, withdrawing ends this match without rewards. This cannot be undone.'
        : zh
          ? '退出后由 AI 接替，其他人保留进度。你无法重新入座，也不会获得本场奖励，可以新开对局。'
          : 'AI takes your seat. Others keep their progress. You cannot rejoin or earn rewards, but can start another match.';
  async function confirm() {
    if (pending || locked) return;
    setPending(true);
    try {
      if (waiting) await leaveRoomSeat(room.id);
      else if (room.currentMatchId)
        await withdrawFromMatch(room.id, room.currentMatchId);
      else throw new Error('missing match');
      dialog.current?.close();
      onExit();
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        className="inline-flex min-h-11 items-center justify-center gap-1 rounded-lg px-2 font-medium disabled:opacity-50"
        onClick={() => {
          setFailed(false);
          dialog.current?.showModal();
        }}
      >
        <LogOut size={17} />
        {label ?? (zh ? '离开牌桌' : 'Leave table')}
      </button>
      <dialog
        ref={dialog}
        role="dialog"
        aria-label={zh ? '离开牌桌' : 'Leave table'}
        onCancel={(event) => {
          if (pending) event.preventDefault();
        }}
        className="m-auto w-[min(92vw,420px)] max-h-[92dvh] overflow-auto rounded-2xl border border-[#ccb583] bg-[#102531] p-6 text-left text-[#fff7e4] shadow-2xl backdrop:bg-black/60"
      >
        <h2 className="mb-3 text-xl font-bold">
          {zh ? '离开牌桌' : 'Leave table'}
        </h2>
        {onKeep && (
          <p className="mb-3 text-sm leading-6 text-[#b7e3d5]">
            {zh
              ? '暂离会保留座位，回来可以继续，但不能新开对局。所有真人离线后牌局暂停。'
              : 'Stepping away keeps your seat and blocks new matches. Play pauses when everyone is offline.'}
          </p>
        )}
        <p className="mb-5 text-sm leading-6">{warning}</p>
        {failed && (
          <p role="alert" className="mb-3 text-sm text-amber-300">
            {zh
              ? '退出未确认，请刷新房间并检查当前设备的控制权。'
              : 'Could not confirm withdrawal. Refresh and check device control.'}
          </p>
        )}
        <div className="flex flex-col gap-2 text-sm">
          {onKeep && (
            <button
              className="min-h-11 rounded-lg bg-[#baebdc] font-bold text-[#102531]"
              disabled={pending}
              onClick={onKeep}
            >
              {zh ? '暂离，保留座位' : 'Keep seat and leave'}
            </button>
          )}
          {!locked && (
            <button
              className="min-h-11 rounded-lg border border-[#ffad95]/50 text-[#ffbda9]"
              disabled={pending}
              onClick={confirm}
            >
              {pending ? '…' : action}
            </button>
          )}
          <button
            className="min-h-11"
            disabled={pending}
            onClick={() => dialog.current?.close()}
          >
            {zh ? '取消' : 'Cancel'}
          </button>
        </div>
      </dialog>
    </>
  );
}
