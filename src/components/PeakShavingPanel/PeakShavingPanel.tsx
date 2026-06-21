import { useEffect, useMemo, useState, useRef } from 'react';
import { Zap, Clock, Sliders, Shield, ChevronDown, ChevronUp, Trash2, Plus, Play, Pause, RotateCcw, Gauge } from 'lucide-react';
import { useMonitorStore } from '@/store/useMonitorStore';
import { DEVICE_GROUPS } from '@/data/mockData';
import { PowerPlan } from '@/types';
import clsx from 'clsx';

const GROUP_NAME_MAP: Record<string, string> = DEVICE_GROUPS.reduce(
  (acc, g) => ({ ...acc, [g.id]: g.name }),
  {}
);

function formatHour(h: number) {
  return `${h.toString().padStart(2, '0')}:00`;
}

export function PeakShavingPanel() {
  const {
    powerPlans,
    simHour,
    powerSnapshot,
    peakShavingLogs,
    setSimHour,
    addPowerPlan,
    updatePowerPlan,
    removePowerPlan,
    clearPeakShavingLogs,
    evaluatePeakShaving,
  } = useMonitorStore();

  const [expandedPlan, setExpandedPlan] = useState<string | null>(null);
  const [isHourAnimating, setIsHourAnimating] = useState(false);
  const [newPlanOpen, setNewPlanOpen] = useState(false);

  const activePlan = useMemo(() => {
    return powerPlans.find(p => {
      if (!p.enabled) return false;
      if (p.startHour <= p.endHour) {
        return simHour >= p.startHour && simHour < p.endHour;
      }
      return simHour >= p.startHour || simHour < p.endHour;
    });
  }, [powerPlans, simHour]);

  const hourRef = useRef(simHour);
  hourRef.current = simHour;

  const handleHourChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const h = parseInt(e.target.value);
    setSimHour(h);
  };

  useEffect(() => {
    if (!isHourAnimating) return;
    const id = window.setInterval(() => {
      setSimHour((hourRef.current + 1) % 24);
    }, 800);
    return () => clearInterval(id);
  }, [isHourAnimating, setSimHour]);

  const toggleAutoHour = () => setIsHourAnimating(v => !v);

  const manualHourStep = (delta: number) => {
    setSimHour((simHour + delta + 24) % 24);
  };

  const stopAutoHour = () => setIsHourAnimating(false);

  const loadPercentage = powerSnapshot.limitKW === 9999 ? 0 : Math.min(100, powerSnapshot.percentage);
  const loadColor = loadPercentage >= 95 ? 'bg-rose-500' : loadPercentage >= 80 ? 'bg-amber-500' : loadPercentage >= 60 ? 'bg-yellow-400' : 'bg-emerald-500';

  return (
    <div className="flex flex-col h-full min-h-0 gap-3">
      <div className="flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-md bg-gradient-to-br from-amber-500/30 to-amber-600/10 border border-amber-500/40 flex items-center justify-center">
            <Zap size={16} className="text-amber-400" />
          </div>
          <div>
            <div className="text-sm font-bold text-cyber-cyan tracking-wider neon-text-cyan">能耗削峰控制</div>
            <div className="text-[10px] text-slate-500 tracking-widest">PEAK SHAVING CONTROL</div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => { stopAutoHour(); setSimHour(new Date().getHours()); }}
            className="p-1.5 rounded border border-slate-600/50 text-slate-400 hover:text-cyber-cyan hover:border-cyber-cyan/50 transition-colors"
            title="重置为当前时间"
          >
            <RotateCcw size={13} />
          </button>
          <button
            onClick={() => { setNewPlanOpen(true); }}
            className="p-1.5 rounded border border-emerald-500/40 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 transition-colors"
            title="新建削峰计划"
          >
            <Plus size={13} />
          </button>
        </div>
      </div>

      <div className="flex-shrink-0 rounded-lg border border-cyber-line/60 bg-slate-900/40 p-3 glow-border relative">
        <div className="hud-corner absolute inset-0 pointer-events-none opacity-60" />
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-1.5">
            <Clock size={13} className="text-cyber-cyan" />
            <span className="text-xs font-semibold text-cyber-cyan">时段模拟</span>
          </div>
          <div className="flex items-center gap-1">
            <button onClick={() => manualHourStep(-1)} className="px-2 py-0.5 text-xs rounded border border-slate-600/50 text-slate-400 hover:bg-slate-700/50 hover:text-cyber-cyan transition-colors">
              -1h
            </button>
            <button
              onClick={isHourAnimating ? stopAutoHour : toggleAutoHour}
              className={clsx(
                'px-2 py-0.5 text-xs rounded border transition-colors flex items-center gap-1',
                isHourAnimating
                  ? 'border-rose-500/50 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20'
                  : 'border-cyber-cyan/50 bg-cyber-cyan/10 text-cyber-cyan hover:bg-cyber-cyan/20'
              )}
            >
              {isHourAnimating ? <><Pause size={11} />停止</> : <><Play size={11} />播送</>}
            </button>
            <button onClick={() => manualHourStep(1)} className="px-2 py-0.5 text-xs rounded border border-slate-600/50 text-slate-400 hover:bg-slate-700/50 hover:text-cyber-cyan transition-colors">
              +1h
            </button>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="font-bold text-2xl text-cyber-cyan neon-text-cyan tabular-nums w-16">
            {formatHour(simHour)}
          </div>
          <div className="flex-1 relative">
            <div className="h-2 rounded-full bg-slate-800/80 relative overflow-hidden">
              <div className="absolute inset-0 flex">
                {Array.from({ length: 24 }).map((_, i) => {
                  const hasPlan = powerPlans.some(p => {
                    if (!p.enabled) return false;
                    if (p.startHour <= p.endHour) return i >= p.startHour && i < p.endHour;
                    return i >= p.startHour || i < p.endHour;
                  });
                  return (
                    <div key={i} className={clsx(
                      'flex-1 border-r border-slate-700/30 last:border-0',
                      hasPlan && 'bg-amber-500/20',
                      i === simHour && 'ring-1 ring-cyber-cyan bg-cyber-cyan/30 z-10'
                    )} />
                  );
                })}
              </div>
            </div>
            <input
              type="range"
              min={0}
              max={23}
              value={simHour}
              onChange={handleHourChange}
              className="absolute inset-0 w-full opacity-0 cursor-pointer"
            />
            <div className="flex justify-between mt-1 text-[9px] text-slate-500 tabular-nums">
              <span>00</span><span>06</span><span>12</span><span>18</span><span>24</span>
            </div>
          </div>
        </div>

        {activePlan && (
          <div className="mt-2 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 flex items-center gap-2">
            <Shield size={12} className="text-amber-400 flex-shrink-0" />
            <div className="text-xs">
              <span className="text-amber-300 font-semibold">当前削峰生效</span>
              <span className="text-amber-200/80">：[{activePlan.name}] {activePlan.startHour}:00-{activePlan.endHour}:00 · 上限 {activePlan.powerLimitKW}KW</span>
            </div>
          </div>
        )}
      </div>

      <div className="flex-shrink-0 rounded-lg border border-cyber-line/60 bg-slate-900/40 p-3">
        <div className="flex items-center gap-1.5 mb-2">
          <Gauge size={13} className="text-cyber-cyan" />
          <span className="text-xs font-semibold text-cyber-cyan">实时功率负载</span>
          {powerSnapshot.limitKW === 9999 ? (
            <span className="ml-auto text-[10px] text-slate-500">非削峰时段</span>
          ) : (
            <span className={clsx(
              'ml-auto text-[10px] font-semibold',
              powerSnapshot.isOverLimit ? 'text-rose-400' : 'text-emerald-400'
            )}>
              {powerSnapshot.isOverLimit ? '⚠ 超限' : '✓ 安全'}
            </span>
          )}
        </div>

        <div className="mb-2">
          <div className="flex justify-between text-[11px] mb-1">
            <span className="text-slate-400">
              {powerSnapshot.totalPowerKW.toFixed(1)} / {powerSnapshot.limitKW === 9999 ? '--' : powerSnapshot.limitKW} KW
            </span>
            <span className="text-slate-500 tabular-nums">{loadPercentage.toFixed(0)}%</span>
          </div>
          <div className="h-4 rounded-md bg-slate-800/80 overflow-hidden relative border border-slate-700/50">
            {powerSnapshot.limitKW !== 9999 && (
              <div className="absolute top-0 bottom-0 w-0.5 bg-rose-400/80 z-10" style={{ left: '90%' }}>
                <div className="absolute -top-1 -left-1 text-[9px] text-rose-300 whitespace-nowrap -translate-y-full">90%</div>
              </div>
            )}
            <div className="h-full flex">
              <div
                className="bg-emerald-500/70 transition-all duration-500"
                style={{ width: `${Math.min(100, (powerSnapshot.corePowerKW / Math.max(1, powerSnapshot.limitKW === 9999 ? 100 : powerSnapshot.limitKW)) * 100)}%` }}
              />
              <div
                className={clsx('transition-all duration-500', loadColor, 'opacity-80')}
                style={{ width: `${Math.min(100, (powerSnapshot.nonCorePowerKW / Math.max(1, powerSnapshot.limitKW === 9999 ? 100 : powerSnapshot.limitKW)) * 100)}%` }}
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded border border-emerald-500/30 bg-emerald-500/5 py-1.5">
            <div className="text-[10px] text-emerald-400/70">核心设备</div>
            <div className="text-sm font-bold text-emerald-400 tabular-nums">{powerSnapshot.corePowerKW.toFixed(1)}KW</div>
          </div>
          <div className="rounded border border-amber-500/30 bg-amber-500/5 py-1.5">
            <div className="text-[10px] text-amber-400/70">非核心设备</div>
            <div className="text-sm font-bold text-amber-400 tabular-nums">{powerSnapshot.nonCorePowerKW.toFixed(1)}KW</div>
          </div>
          <div className="rounded border border-rose-500/30 bg-rose-500/5 py-1.5">
            <div className="text-[10px] text-rose-400/70">已关断</div>
            <div className="text-sm font-bold text-rose-400 tabular-nums">{powerSnapshot.shedDevices.length}台</div>
          </div>
        </div>

        {powerSnapshot.shedDevices.length > 0 && (
          <div className="mt-2 text-[10px] text-slate-400">
            削峰关断清单：{powerSnapshot.shedDevices.map(id => useMonitorStore.getState().devices[id]?.name).join('、')}
          </div>
        )}
      </div>

      <div className="flex-1 min-h-0 grid grid-rows-[auto_1fr_auto] gap-3 overflow-hidden">
        <div className="flex items-center gap-1.5 flex-shrink-0">
          <Sliders size={13} className="text-cyber-cyan" />
          <span className="text-xs font-semibold text-cyber-cyan">削峰计划 (powerPlans)</span>
          <span className="ml-2 text-[10px] text-slate-500">{powerPlans.length}条</span>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-2">
          {powerPlans.map((plan) => (
            <PlanCard
              key={plan.id}
              plan={plan}
              isActive={activePlan?.id === plan.id}
              expanded={expandedPlan === plan.id}
              onToggle={() => setExpandedPlan(expandedPlan === plan.id ? null : plan.id)}
              onUpdate={(patch) => updatePowerPlan(plan.id, patch)}
              onRemove={() => removePowerPlan(plan.id)}
            />
          ))}
          {powerPlans.length === 0 && (
            <div className="text-center text-slate-500 text-xs py-8 border border-dashed border-slate-700/50 rounded-lg">
              暂无削峰计划，点击 + 创建
            </div>
          )}
        </div>

        <div className="flex-shrink-0 rounded border border-cyber-line/40 bg-slate-900/60">
          <div className="flex items-center justify-between px-2 py-1 border-b border-slate-700/50">
            <span className="text-[11px] text-slate-400">削峰事件日志</span>
            <button
              onClick={() => { clearPeakShavingLogs(); }}
              className="text-[10px] text-slate-500 hover:text-rose-400 transition-colors"
            >清空</button>
          </div>
          <div className="max-h-28 overflow-y-auto px-2 py-1 text-[10px] space-y-0.5 font-mono">
            {peakShavingLogs.length === 0 && (
              <div className="text-slate-600 text-center py-2">拖动时段或开启设备，触发削峰...</div>
            )}
            {peakShavingLogs.map(log => (
              <div key={log.id} className={clsx(
                'flex gap-2 leading-tight py-0.5',
                log.type === 'over-limit' && 'text-rose-400',
                log.type === 'shed' && 'text-amber-400',
                log.type === 'restore' && 'text-emerald-400',
                log.type === 'plan-enter' && 'text-orange-400',
                log.type === 'plan-exit' && 'text-sky-400',
              )}>
                <span className="text-slate-600 flex-shrink-0 tabular-nums">
                  {new Date(log.timestamp).toLocaleTimeString('zh-CN', { hour12: false })}
                </span>
                <span>{log.message}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {newPlanOpen && (
        <NewPlanModal
          onClose={() => setNewPlanOpen(false)}
          onConfirm={(p) => { addPowerPlan(p); setNewPlanOpen(false); setTimeout(() => evaluatePeakShaving(), 0); }}
        />
      )}
    </div>
  );
}

interface PlanCardProps {
  plan: PowerPlan;
  isActive: boolean;
  expanded: boolean;
  onToggle: () => void;
  onUpdate: (patch: Partial<PowerPlan>) => void;
  onRemove: () => void;
}

function PlanCard({ plan, isActive, expanded, onToggle, onUpdate, onRemove }: PlanCardProps) {
  return (
    <div className={clsx(
      'rounded-lg border transition-colors overflow-hidden',
      isActive
        ? 'border-amber-500/50 bg-amber-500/5 shadow-md shadow-amber-500/10'
        : plan.enabled
          ? 'border-cyber-line/50 bg-slate-800/30'
          : 'border-slate-700/40 bg-slate-800/10 opacity-70'
    )}>
      <div className="flex items-center gap-2 px-2.5 py-2 cursor-pointer" onClick={onToggle}>
        <div className={clsx(
          'w-2 h-2 rounded-full flex-shrink-0',
          isActive ? 'bg-amber-400 shadow-[0_0_6px] shadow-amber-400 animate-pulse'
            : plan.enabled ? 'bg-emerald-400' : 'bg-slate-600'
        )} />
        <div className="flex-1 min-w-0">
          <div className="text-xs font-semibold text-slate-200 truncate">{plan.name}</div>
          <div className="text-[10px] text-slate-500 tabular-nums">
            {plan.startHour}:00-{plan.endHour}:00 · 上限 {plan.powerLimitKW}KW ·
            <span className="text-cyber-cyan/70 ml-1">
              {plan.deviceGroupIds.map(g => GROUP_NAME_MAP[g] || g).join('/')}
            </span>
          </div>
        </div>
        <button
          onClick={(e) => { e.stopPropagation(); onUpdate({ enabled: !plan.enabled }); }}
          className={clsx(
            'w-9 h-5 rounded-full relative flex-shrink-0 transition-colors',
            plan.enabled ? 'bg-emerald-500/40 border border-emerald-500/60' : 'bg-slate-700 border border-slate-600'
          )}
        >
          <div className={clsx(
            'absolute top-0.5 w-4 h-4 rounded-full transition-all',
            plan.enabled
              ? 'left-4 bg-emerald-300 shadow-[0_0_4px] shadow-emerald-400'
              : 'left-0.5 bg-slate-400'
          )} />
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); if (confirm(`删除削峰计划 [${plan.name}]?`)) onRemove(); }}
          className="p-1 text-slate-500 hover:text-rose-400 transition-colors flex-shrink-0"
        >
          <Trash2 size={12} />
        </button>
        {expanded ? <ChevronUp size={14} className="text-slate-400 flex-shrink-0" /> : <ChevronDown size={14} className="text-slate-400 flex-shrink-0" />}
      </div>

      {expanded && (
        <div className="px-2.5 pb-2.5 pt-1 border-t border-slate-700/40 space-y-2 bg-slate-900/30">
          <div>
            <label className="text-[10px] text-slate-500 block mb-1">计划名称</label>
            <input
              value={plan.name}
              onChange={(e) => onUpdate({ name: e.target.value })}
              className="w-full text-xs bg-slate-800/80 border border-slate-700/70 rounded px-2 py-1 text-slate-200 focus:border-cyber-cyan/50 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[10px] text-slate-500 block mb-1">开始时段 (时)</label>
              <input
                type="number" min={0} max={23}
                value={plan.startHour}
                onChange={(e) => onUpdate({ startHour: Math.max(0, Math.min(23, parseInt(e.target.value) || 0)) })}
                className="w-full text-xs bg-slate-800/80 border border-slate-700/70 rounded px-2 py-1 text-slate-200 focus:border-cyber-cyan/50 focus:outline-none tabular-nums"
              />
            </div>
            <div>
              <label className="text-[10px] text-slate-500 block mb-1">结束时段 (时)</label>
              <input
                type="number" min={0} max={23}
                value={plan.endHour}
                onChange={(e) => onUpdate({ endHour: Math.max(0, Math.min(23, parseInt(e.target.value) || 0)) })}
                className="w-full text-xs bg-slate-800/80 border border-slate-700/70 rounded px-2 py-1 text-slate-200 focus:border-cyber-cyan/50 focus:outline-none tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="text-[10px] text-slate-500 block mb-1">功率上限 (KW)</label>
            <input
              type="number" min={1} step={1}
              value={plan.powerLimitKW}
              onChange={(e) => onUpdate({ powerLimitKW: Math.max(1, parseInt(e.target.value) || 1) })}
              className="w-full text-xs bg-slate-800/80 border border-slate-700/70 rounded px-2 py-1 text-slate-200 focus:border-cyber-cyan/50 focus:outline-none tabular-nums"
            />
          </div>

          <div>
            <label className="text-[10px] text-slate-500 block mb-1">适用设备组</label>
            <div className="flex flex-wrap gap-1.5">
              {DEVICE_GROUPS.map(g => {
                const checked = plan.deviceGroupIds.includes(g.id);
                return (
                  <label key={g.id} className={clsx(
                    'cursor-pointer text-[11px] px-2 py-0.5 rounded border transition-colors select-none',
                    checked
                      ? 'border-cyber-cyan/50 bg-cyber-cyan/10 text-cyber-cyan'
                      : 'border-slate-600/50 bg-slate-800/50 text-slate-400 hover:border-slate-500'
                  )}>
                    <input
                      type="checkbox" className="hidden"
                      checked={checked}
                      onChange={() => {
                        const newIds = checked
                          ? plan.deviceGroupIds.filter(x => x !== g.id)
                          : [...plan.deviceGroupIds, g.id];
                        onUpdate({ deviceGroupIds: newIds });
                      }}
                    />
                    <span className={clsx(checked && 'text-cyber-cyan')}>{g.name}</span>
                  </label>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface NewPlanModalProps {
  onClose: () => void;
  onConfirm: (p: Omit<PowerPlan, 'id'>) => void;
}

function NewPlanModal({ onClose, onConfirm }: NewPlanModalProps) {
  const [name, setName] = useState('新削峰计划');
  const [startHour, setStartHour] = useState(10);
  const [endHour, setEndHour] = useState(14);
  const [powerLimitKW, setPowerLimitKW] = useState(50);
  const [deviceGroupIds, setDeviceGroupIds] = useState<string[]>(['cnc', 'logistics']);
  const [enabled, setEnabled] = useState(true);

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="w-full max-w-md rounded-xl border border-cyber-cyan/40 bg-slate-900 p-4 shadow-2xl glow-border relative"
        onClick={e => e.stopPropagation()}
      >
        <div className="hud-corner absolute inset-0 pointer-events-none opacity-60" />
        <div className="flex items-center gap-2 mb-4">
          <div className="w-8 h-8 rounded-md bg-cyber-cyan/10 border border-cyber-cyan/40 flex items-center justify-center">
            <Zap size={16} className="text-cyber-cyan" />
          </div>
          <div>
            <div className="text-sm font-bold text-cyber-cyan">新建削峰计划</div>
            <div className="text-[10px] text-slate-500 tracking-widest">CREATE POWER PLAN</div>
          </div>
        </div>

        <div className="space-y-3">
          <div>
            <label className="text-[11px] text-slate-400 block mb-1">计划名称</label>
            <input value={name} onChange={e => setName(e.target.value)}
              className="w-full text-sm bg-slate-800/80 border border-slate-700/70 rounded px-2.5 py-1.5 text-slate-200 focus:border-cyber-cyan/50 focus:outline-none" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">开始（时）</label>
              <input type="number" min={0} max={23} value={startHour}
                onChange={e => setStartHour(Math.max(0, Math.min(23, parseInt(e.target.value) || 0)))}
                className="w-full text-sm bg-slate-800/80 border border-slate-700/70 rounded px-2.5 py-1.5 text-slate-200 focus:border-cyber-cyan/50 focus:outline-none tabular-nums" />
            </div>
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">结束（时）</label>
              <input type="number" min={0} max={23} value={endHour}
                onChange={e => setEndHour(Math.max(0, Math.min(23, parseInt(e.target.value) || 0)))}
                className="w-full text-sm bg-slate-800/80 border border-slate-700/70 rounded px-2.5 py-1.5 text-slate-200 focus:border-cyber-cyan/50 focus:outline-none tabular-nums" />
            </div>
          </div>
          <div>
            <label className="text-[11px] text-slate-400 block mb-1">功率上限 (KW)</label>
            <input type="number" min={1} step={1} value={powerLimitKW}
              onChange={e => setPowerLimitKW(Math.max(1, parseInt(e.target.value) || 1))}
              className="w-full text-sm bg-slate-800/80 border border-slate-700/70 rounded px-2.5 py-1.5 text-slate-200 focus:border-cyber-cyan/50 focus:outline-none tabular-nums" />
          </div>
          <div>
            <label className="text-[11px] text-slate-400 block mb-1">适用设备组</label>
            <div className="flex flex-wrap gap-2">
              {DEVICE_GROUPS.map(g => {
                const checked = deviceGroupIds.includes(g.id);
                return (
                  <label key={g.id} className={clsx(
                    'cursor-pointer text-xs px-3 py-1 rounded border transition-colors select-none',
                    checked
                      ? 'border-cyber-cyan/50 bg-cyber-cyan/10 text-cyber-cyan'
                      : 'border-slate-600/50 bg-slate-800/50 text-slate-400 hover:border-slate-500'
                  )}>
                    <input type="checkbox" className="hidden" checked={checked}
                      onChange={() => setDeviceGroupIds(checked ? deviceGroupIds.filter(x => x !== g.id) : [...deviceGroupIds, g.id])} />
                    {g.name}
                  </label>
                );
              })}
            </div>
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)}
              className="w-4 h-4 rounded border-slate-600 bg-slate-800 text-cyber-cyan focus:ring-cyber-cyan/50" />
            <span className="text-xs text-slate-300">立即启用</span>
          </label>
        </div>

        <div className="flex justify-end gap-2 mt-5">
          <button onClick={onClose} className="px-4 py-1.5 text-xs rounded border border-slate-600/50 text-slate-400 hover:bg-slate-800/50 transition-colors">
            取消
          </button>
          <button
            onClick={() => onConfirm({ name, startHour, endHour, powerLimitKW, deviceGroupIds, enabled })}
            className="px-4 py-1.5 text-xs rounded border border-emerald-500/50 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20 transition-colors font-semibold"
          >
            创建计划
          </button>
        </div>
      </div>
    </div>
  );
}
