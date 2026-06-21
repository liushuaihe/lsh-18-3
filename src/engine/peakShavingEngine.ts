import { Device, DeviceStatus, PowerPlan, PowerSnapshot, PeakShavingLog } from '../types';
import { isDeviceRunning } from './stateMachine';

export function getActivePlan(plans: PowerPlan[], currentHour: number): PowerPlan | undefined {
  return plans.find(p => {
    if (!p.enabled) return false;
    if (p.startHour <= p.endHour) {
      return currentHour >= p.startHour && currentHour < p.endHour;
    }
    return currentHour >= p.startHour || currentHour < p.endHour;
  });
}

export function calculateGroupPower(
  devices: Record<string, Device>,
  groupDeviceIds: string[]
): { total: number; core: number; nonCore: number } {
  let total = 0;
  let core = 0;
  let nonCore = 0;
  for (const id of groupDeviceIds) {
    const d = devices[id];
    if (!d) continue;
    if (!isDeviceRunning(d.status)) continue;
    const p = d.powerConsumption;
    total += p;
    if (d.isCore) core += p;
    else nonCore += p;
  }
  return { total, core, nonCore };
}

export function getDevicesInGroups(
  devices: Record<string, Device>,
  groupDeviceIdsMap: Record<string, string[]>,
  planGroupIds: string[]
): Device[] {
  const ids = new Set<string>();
  for (const gid of planGroupIds) {
    const devIds = groupDeviceIdsMap[gid] || [];
    devIds.forEach(id => ids.add(id));
  }
  return Array.from(ids).map(id => devices[id]).filter(Boolean);
}

export interface ShedResult {
  shed: string[];
  remaining: string[];
  powerBefore: number;
  powerAfter: number;
  newDevices: Record<string, Device>;
  logs: PeakShavingLog[];
}

export function tryShedNonCore(
  devices: Record<string, Device>,
  planDevices: Device[],
  limitKW: number,
  now: number
): ShedResult {
  const newDevices = { ...devices };
  const shed: string[] = [];
  const logs: PeakShavingLog[] = [];

  const getTotal = () =>
    planDevices.reduce((sum, d) => {
      const cur = newDevices[d.id];
      return sum + (cur && isDeviceRunning(cur.status) ? cur.powerConsumption : 0);
    }, 0);

  let current = getTotal();
  const powerBefore = current;

  if (current <= limitKW) {
    return { shed, remaining: [], powerBefore, powerAfter: current, newDevices, logs };
  }

  const nonCoreSorted = planDevices
    .filter(d => !d.isCore && isDeviceRunning(newDevices[d.id]?.status))
    .sort((a, b) => b.powerConsumption - a.powerConsumption);

  for (const d of nonCoreSorted) {
    if (current <= limitKW) break;
    const dev = newDevices[d.id];
    if (!dev || !isDeviceRunning(dev.status)) continue;

    newDevices[d.id] = {
      ...dev,
      status: DeviceStatus.BLOCKED,
      blockReason: `削峰: 功率超限 ${limitKW}KW, 非核心设备关断`,
      lastStatusChange: now,
    };
    shed.push(d.id);
    current -= dev.powerConsumption;
  }

  if (shed.length > 0) {
    const names = shed.map(id => newDevices[id]?.name || id).join('、');
    logs.push({
      id: `SHED-${now}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: now,
      type: 'shed',
      message: `🟡 功率削峰: 关断非核心设备 [${names}], 负载 ${powerBefore.toFixed(1)}KW → ${current.toFixed(1)}KW`,
      powerBefore,
      powerAfter: current,
      deviceIds: shed,
    });
  }

  if (current > limitKW) {
    logs.push({
      id: `OVER-${now}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: now,
      type: 'over-limit',
      message: `🔴 削峰后仍超限: 当前 ${current.toFixed(1)}KW / 上限 ${limitKW}KW, 核心设备占用`,
      powerBefore,
      powerAfter: current,
    });
  }

  return { shed, remaining: [], powerBefore, powerAfter: current, newDevices, logs };
}

export function restoreShedDevices(
  devices: Record<string, Device>,
  limitKW: number,
  planDevices: Device[],
  now: number
): { newDevices: Record<string, Device>; logs: PeakShavingLog[] } {
  const newDevices = { ...devices };
  const logs: PeakShavingLog[] = [];

  const getTotal = () =>
    planDevices.reduce((sum, d) => {
      const cur = newDevices[d.id];
      return sum + (cur && isDeviceRunning(cur.status) ? cur.powerConsumption : 0);
    }, 0);

  const blocked = planDevices
    .filter(d => newDevices[d.id]?.status === DeviceStatus.BLOCKED && newDevices[d.id]?.blockReason?.startsWith('削峰:'))
    .sort((a, b) => a.powerConsumption - b.powerConsumption);

  const restored: string[] = [];

  for (const d of blocked) {
    const curTotal = getTotal();
    if (curTotal + d.powerConsumption > limitKW * 0.9) break;
    const dev = newDevices[d.id];
    newDevices[d.id] = {
      ...dev,
      status: DeviceStatus.OFF,
      blockReason: undefined,
      lastStatusChange: now,
    };
    restored.push(d.id);
  }

  if (restored.length > 0) {
    const names = restored.map(id => newDevices[id]?.name || id).join('、');
    logs.push({
      id: `RESTORE-${now}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: now,
      type: 'restore',
      message: `🟢 削峰解除: 恢复非核心设备 [${names}] 可用`,
      deviceIds: restored,
    });
  }

  return { newDevices, logs };
}

export function buildPowerSnapshot(
  devices: Record<string, Device>,
  plan: PowerPlan | undefined,
  groupDeviceIdsMap: Record<string, string[]>,
  shedDeviceIds: string[]
): PowerSnapshot {
  const allDevices = Object.values(devices);
  let total = 0;
  let core = 0;
  let nonCore = 0;

  const relevantIds = plan && plan.deviceGroupIds.length > 0
    ? new Set(plan.deviceGroupIds.flatMap(gid => groupDeviceIdsMap[gid] || []))
    : null;

  for (const d of allDevices) {
    if (relevantIds && !relevantIds.has(d.id)) continue;
    if (!isDeviceRunning(d.status)) continue;
    total += d.powerConsumption;
    if (d.isCore) core += d.powerConsumption;
    else nonCore += d.powerConsumption;
  }

  const limit = plan?.powerLimitKW ?? 9999;
  return {
    totalPowerKW: total,
    corePowerKW: core,
    nonCorePowerKW: nonCore,
    limitKW: limit,
    isOverLimit: total > limit,
    percentage: limit === 9999 ? 0 : Math.min(100, (total / limit) * 100),
    shedDevices: shedDeviceIds,
    activePlanId: plan?.id,
  };
}

export function canStartNonCoreDevice(
  devices: Record<string, Device>,
  device: Device,
  plan: PowerPlan | undefined,
  groupDeviceIdsMap: Record<string, string[]>
): { allowed: boolean; reason?: string } {
  if (device.isCore || !plan) return { allowed: true };

  const relevantIds = new Set(plan.deviceGroupIds.flatMap(gid => groupDeviceIdsMap[gid] || []));
  if (!relevantIds.has(device.id)) return { allowed: true };

  let total = 0;
  for (const id of relevantIds) {
    const d = devices[id];
    if (!d) continue;
    if (!isDeviceRunning(d.status)) continue;
    total += d.powerConsumption;
  }

  if (total + device.powerConsumption > plan.powerLimitKW) {
    return {
      allowed: false,
      reason: `削峰时段 (${plan.startHour}:00-${plan.endHour}:00) 功率上限 ${plan.powerLimitKW}KW, 启动后将超限 (当前 ${total.toFixed(1)}KW + ${device.powerConsumption}KW)`,
    };
  }

  return { allowed: true };
}
