import { create } from 'zustand';
import {
  Device,
  DeviceStatus,
  TempSensor,
  Alert,
  ToggleResult,
  TracePath,
  PowerPlan,
  PowerSnapshot,
  PeakShavingLog,
} from '../types';
import { MOCK_DEVICES, MOCK_SENSORS, DEVICE_GROUPS } from '../data/mockData';
import {
  canDeviceStart,
  getDependencyOrder,
  getAllDownstreamRecursive,
  buildTracePath,
} from '../engine/dependencyEngine';
import { applyTransition, isDeviceRunning } from '../engine/stateMachine';
import { recomputeAllThresholds, evaluateAlertLevel } from '../engine/thresholdEngine';
import { checkAndTriggerFuse, createTemperatureAlert } from '../engine/fuseEngine';
import {
  getActivePlan,
  getDevicesInGroups,
  tryShedNonCore,
  restoreShedDevices,
  buildPowerSnapshot,
  canStartNonCoreDevice,
} from '../engine/peakShavingEngine';

const GROUP_DEVICE_MAP: Record<string, string[]> = DEVICE_GROUPS.reduce(
  (acc, g) => ({ ...acc, [g.id]: g.deviceIds }),
  {}
);

const DEFAULT_PLANS: PowerPlan[] = [
  {
    id: 'PLAN-PEAK-DAY',
    name: '日间高峰削峰',
    startHour: 9,
    endHour: 12,
    powerLimitKW: 45,
    deviceGroupIds: ['cnc', 'logistics', 'chiller'],
    enabled: true,
  },
  {
    id: 'PLAN-PEAK-EVE',
    name: '晚间高峰削峰',
    startHour: 18,
    endHour: 21,
    powerLimitKW: 50,
    deviceGroupIds: ['cnc', 'logistics'],
    enabled: true,
  },
  {
    id: 'PLAN-NIGHT',
    name: '夜间节能模式',
    startHour: 23,
    endHour: 6,
    powerLimitKW: 30,
    deviceGroupIds: ['cnc', 'logistics', 'chiller', 'power'],
    enabled: false,
  },
];

interface MonitorStore {
  devices: Record<string, Device>;
  sensors: Record<string, TempSensor>;
  alerts: Alert[];
  globalFuseActive: boolean;
  fuseReason?: string;
  fuseTimestamp?: number;
  tracePath: TracePath | null;
  visualFlash: 'fault' | 'fuse' | null;

  powerPlans: PowerPlan[];
  simHour: number;
  powerSnapshot: PowerSnapshot;
  peakShavingLogs: PeakShavingLog[];
  shedDeviceIds: string[];

  toggleDevice: (deviceId: string) => ToggleResult;
  startDependencyChain: (deviceId: string) => ToggleResult;
  simulateFault: (deviceId: string, faultCode: string) => void;
  simulateSpike: (deviceId: string, targetTemp: number) => void;
  acknowledgeAlert: (alertId: string) => void;
  resetFuse: () => void;
  forceShutdownAll: () => void;
  clearTracePath: () => void;
  setVisualFlash: (v: 'fault' | 'fuse' | null) => void;
  tickTemperature: () => void;
  updateSensorTemp: (sensorId: string, temp: number) => void;

  addPowerPlan: (plan: Omit<PowerPlan, 'id'>) => void;
  updatePowerPlan: (id: string, patch: Partial<PowerPlan>) => void;
  removePowerPlan: (id: string) => void;
  setSimHour: (h: number) => void;
  evaluatePeakShaving: (extraLogs?: PeakShavingLog[]) => void;
  clearPeakShavingLogs: () => void;
}

export const useMonitorStore = create<MonitorStore>((set, get) => ({
  devices: { ...MOCK_DEVICES },
  sensors: { ...MOCK_SENSORS },
  alerts: [],
  globalFuseActive: false,
  tracePath: null,
  visualFlash: null,

  powerPlans: DEFAULT_PLANS,
  simHour: new Date().getHours(),
  powerSnapshot: {
    totalPowerKW: 0,
    corePowerKW: 0,
    nonCorePowerKW: 0,
    limitKW: 9999,
    isOverLimit: false,
    percentage: 0,
    shedDevices: [],
  },
  peakShavingLogs: [],
  shedDeviceIds: [],

  toggleDevice: (deviceId: string) => {
    const state = get();
    const device = state.devices[deviceId];
    if (!device) return { success: false, message: '设备不存在' };

    if (state.globalFuseActive) {
      return { success: false, message: '全局熔断激活，无法操作设备' };
    }

    if (isDeviceRunning(device.status) || device.status === DeviceStatus.STANDBY) {
      const downstream = getAllDownstreamRecursive(deviceId, state.devices);
      const stillRunning = downstream.filter(id => isDeviceRunning(state.devices[id].status));
      if (stillRunning.length > 0) {
        return {
          success: false,
          message: `存在下游设备仍在运行，请先关闭: ${stillRunning.map(id => state.devices[id]?.name).join('、')}`,
          blockedDependencies: stillRunning,
        };
      }

      const transitioned = applyTransition(device, { type: 'TURN_OFF' });
      if (!transitioned) return { success: false, message: '状态转换失败' };

      set(() => {
        let newDevices = { ...state.devices, [deviceId]: transitioned };
        let newSensors = recomputeAllThresholds(newDevices, state.sensors);
        if (newSensors[device.tempSensorId]) {
          newSensors = {
            ...newSensors,
            [device.tempSensorId]: {
              ...newSensors[device.tempSensorId],
              currentTemp: newSensors[device.tempSensorId].baseTemp,
              alertLevel: 'normal',
            },
          };
        }
        return { devices: newDevices, sensors: newSensors };
      });
      return { success: true };
    }

    const check = canDeviceStart(device, state.devices);
    if (!check.canStart) {
      const missingNames = check.missingDeps.map(id => state.devices[id]?.name || id).join('、');
      return {
        success: false,
        message: `依赖设备未就绪: ${missingNames}`,
        blockedDependencies: check.missingDeps,
      };
    }

    const activePlan = getActivePlan(state.powerPlans, state.simHour);
    const shaveCheck = canStartNonCoreDevice(state.devices, device, activePlan, GROUP_DEVICE_MAP);
    if (!shaveCheck.allowed) {
      return { success: false, message: shaveCheck.reason };
    }

    const transitioned = applyTransition(device, { type: 'TURN_ON' });
    if (!transitioned) return { success: false, message: '状态转换失败' };

    set(() => {
      let newDevices = { ...state.devices, [deviceId]: transitioned };
      const newSensors = recomputeAllThresholds(newDevices, state.sensors);
      return { devices: newDevices, sensors: newSensors };
    });

    setTimeout(() => {
      const s = get();
      const dev = s.devices[deviceId];
      if (dev && dev.status === DeviceStatus.STANDBY) {
        const selfChecked = applyTransition(dev, { type: 'SELF_CHECK_DONE' });
        if (selfChecked) {
          set(prev => {
            const nd = { ...prev.devices, [deviceId]: selfChecked };
            const ns = recomputeAllThresholds(nd, prev.sensors);
            return { devices: nd, sensors: ns };
          });
        }
      }
    }, 600 + Math.random() * 400);

    return { success: true };
  },

  startDependencyChain: (deviceId: string) => {
    const state = get();
    const device = state.devices[deviceId];
    if (!device) return { success: false, message: '设备不存在' };

    if (state.globalFuseActive) {
      return { success: false, message: '全局熔断激活，无法操作设备' };
    }

    const order = getDependencyOrder(deviceId, state.devices);
    const failedOn: string[] = [];

    for (const id of order) {
      if (id === deviceId && isDeviceRunning(state.devices[id].status)) continue;
      const result = get().toggleDevice(id);
      if (!result.success) {
        failedOn.push(`${state.devices[id]?.name || id}: ${result.message}`);
      }
    }

    return {
      success: failedOn.length === 0,
      message: failedOn.length > 0 ? `部分设备启动失败: ${failedOn.join('; ')}` : '依赖链启动完成',
    };
  },

  simulateFault: (deviceId: string, faultCode: string) => {
    const state = get();
    const device = state.devices[deviceId];
    if (!device) return;

    const transitioned = applyTransition(device, { type: 'FAULT', faultCode });
    if (!transitioned) return;

    let newDevices = { ...state.devices, [deviceId]: transitioned };
    const downstream = getAllDownstreamRecursive(deviceId, state.devices);

    for (const dId of downstream) {
      const dev = newDevices[dId];
      if (!dev) continue;
      if (dev.status !== DeviceStatus.OFF && dev.status !== DeviceStatus.FAULT && dev.status !== DeviceStatus.FUSED) {
        const blocked = applyTransition(dev, {
          type: 'BLOCK',
          reason: `上游设备 [${device.name}] 故障 (${faultCode})`,
        });
        if (blocked) newDevices[dId] = blocked;
      }
    }

    let newSensors = recomputeAllThresholds(newDevices, state.sensors);
    for (const dId of [deviceId, ...downstream]) {
      const dev = newDevices[dId];
      if (dev && newSensors[dev.tempSensorId]) {
        newSensors = {
          ...newSensors,
          [dev.tempSensorId]: {
            ...newSensors[dev.tempSensorId],
            alertLevel: 'critical',
            currentTemp: Math.min(
              newSensors[dev.tempSensorId].currentTemp + 5,
              newSensors[dev.tempSensorId].fuseThreshold + 2
            ),
          },
        };
      }
    }

    const trace = buildTracePath(deviceId, newDevices);
    const now = Date.now();
    const newAlerts = [...state.alerts];
    newAlerts.unshift({
      id: `FAULT-${now}-${deviceId}`,
      timestamp: now,
      deviceId,
      sensorId: device.tempSensorId,
      level: 'critical',
      message: `🔴 [${device.name}] 硬件故障: 代码 ${faultCode}`,
      acknowledged: false,
    });

    set({
      devices: newDevices,
      sensors: newSensors,
      alerts: newAlerts.slice(0, 100),
      tracePath: trace,
      visualFlash: 'fault',
    });

    setTimeout(() => get().setVisualFlash(null), 1200);
  },

  simulateSpike: (deviceId: string, targetTemp: number) => {
    const state = get();
    const device = state.devices[deviceId];
    if (!device) return;
    const sensor = state.sensors[device.tempSensorId];
    if (!sensor) return;
    get().updateSensorTemp(sensor.id, targetTemp);
  },

  acknowledgeAlert: (alertId: string) => {
    set(prev => ({
      alerts: prev.alerts.map(a => (a.id === alertId ? { ...a, acknowledged: true } : a)),
    }));
  },

  resetFuse: () => {
    const state = get();
    if (!state.globalFuseActive) return;

    const newDevices: Record<string, Device> = {};
    for (const [id, dev] of Object.entries(state.devices)) {
      if (dev.status === DeviceStatus.FUSED) {
        const reset = applyTransition(dev, { type: 'RESET_FAULT' });
        newDevices[id] = reset || dev;
      } else if (dev.status === DeviceStatus.BLOCKED) {
        const unblocked = applyTransition(dev, { type: 'UNBLOCK' });
        newDevices[id] = unblocked || dev;
      } else {
        newDevices[id] = dev;
      }
    }

    const newSensors: Record<string, TempSensor> = {};
    for (const [id, s] of Object.entries(state.sensors)) {
      newSensors[id] = {
        ...s,
        currentTemp: s.baseTemp,
        alertLevel: 'normal',
        tempHistory: [],
      };
    }

    set({
      devices: newDevices,
      sensors: recomputeAllThresholds(newDevices, newSensors),
      globalFuseActive: false,
      fuseReason: undefined,
      fuseTimestamp: undefined,
      tracePath: null,
    });
  },

  forceShutdownAll: () => {
    const state = get();
    const newDevices: Record<string, Device> = {};
    for (const [id, dev] of Object.entries(state.devices)) {
      if (dev.status !== DeviceStatus.OFF && dev.status !== DeviceStatus.FAULT && dev.status !== DeviceStatus.FUSED) {
        const off = applyTransition(dev, { type: 'TURN_OFF' });
        newDevices[id] = off || dev;
      } else {
        newDevices[id] = dev;
      }
    }
    const newSensors: Record<string, TempSensor> = {};
    for (const [id, s] of Object.entries(state.sensors)) {
      newSensors[id] = {
        ...s,
        currentTemp: s.baseTemp,
        alertLevel: 'normal',
        tempHistory: [],
      };
    }
    set({
      devices: newDevices,
      sensors: recomputeAllThresholds(newDevices, newSensors),
      globalFuseActive: false,
      fuseReason: undefined,
    });
  },

  clearTracePath: () => set({ tracePath: null }),
  setVisualFlash: (v) => set({ visualFlash: v }),

  tickTemperature: () => {
    const state = get();
    const now = Date.now();
    let newSensors: Record<string, TempSensor> = { ...state.sensors };
    let newAlerts = [...state.alerts];
    let newDevices = { ...state.devices };

    for (const sensor of Object.values(state.sensors)) {
      const dev = state.devices[sensor.deviceId];
      if (!dev) continue;

      let target = sensor.baseTemp;
      let drift = 0;

      if (dev.status === DeviceStatus.STANDBY) {
        target = sensor.targetTemp * 0.5 + sensor.baseTemp * 0.5;
        drift = (Math.random() - 0.45) * 0.8;
      } else if (dev.status === DeviceStatus.ON || dev.status === DeviceStatus.WARNING) {
        target = sensor.targetTemp;
        drift = (Math.random() - 0.45) * 1.8;
        if (dev.isCore) drift += (Math.random() * 0.6);
      } else {
        target = sensor.baseTemp;
        drift = (Math.random() - 0.5) * 0.3;
      }

      const diff = target - sensor.currentTemp;
      const nextVal = sensor.currentTemp + diff * 0.05 + drift;

      const hist = [...sensor.tempHistory, { t: now, v: nextVal }];
      while (hist.length > 0 && now - hist[0].t > 60 * 1000) hist.shift();

      newSensors[sensor.id] = {
        ...newSensors[sensor.id],
        currentTemp: nextVal,
        tempHistory: hist,
      };
    }

    for (const sid of Object.keys(newSensors)) {
      const s = newSensors[sid];
      const dev = newDevices[s.deviceId];
      if (!dev) continue;

      const level = evaluateAlertLevel(s.currentTemp, s);
      newSensors[sid] = { ...s, alertLevel: level };

      if (dev.status === DeviceStatus.ON && level === 'warning') {
        const warned = applyTransition(dev, { type: 'TEMP_WARNING' });
        if (warned) newDevices[s.deviceId] = warned;
        const alert = createTemperatureAlert(dev, s, 'warning', now);
        if (alert && !newAlerts.some(a => a.sensorId === sid && a.level === 'warning' && (now - a.timestamp) < 5000)) {
          newAlerts.unshift(alert);
        }
      } else if (dev.status === DeviceStatus.WARNING && level === 'normal') {
        const back = applyTransition(dev, { type: 'TEMP_NORMAL' });
        if (back) newDevices[s.deviceId] = back;
      } else if (level === 'critical') {
        const dev2 = newDevices[s.deviceId];
        if (dev2 && dev2.status !== DeviceStatus.FAULT && dev2.status !== DeviceStatus.FUSED) {
          const crit = applyTransition(dev2, { type: 'FAULT', faultCode: 'TEMP-CRIT' });
          if (crit) {
            newDevices[s.deviceId] = crit;
            const downstream = getAllDownstreamRecursive(s.deviceId, newDevices);
            for (const dId of downstream) {
              const dd = newDevices[dId];
              if (dd && dd.status !== DeviceStatus.OFF && dd.status !== DeviceStatus.FAULT && dd.status !== DeviceStatus.FUSED) {
                const blocked = applyTransition(dd, { type: 'BLOCK', reason: `上游温度严重告警` });
                if (blocked) newDevices[dId] = blocked;
              }
            }
          }
        }
        const alert = createTemperatureAlert(dev, s, 'critical', now);
        if (alert && !newAlerts.some(a => a.sensorId === sid && a.level === 'critical' && (now - a.timestamp) < 3000)) {
          newAlerts.unshift(alert);
        }
      }
    }

    newSensors = recomputeAllThresholds(newDevices, newSensors);

    const fuseResult = checkAndTriggerFuse(newDevices, newSensors, newAlerts, now);
    if (fuseResult.globalFuseActive && !state.globalFuseActive) {
      setTimeout(() => get().setVisualFlash('fuse'), 0);
      setTimeout(() => get().setVisualFlash(null), 1500);
    }

    set({
      devices: fuseResult.devices,
      sensors: fuseResult.sensors,
      alerts: fuseResult.alerts.slice(0, 100),
      globalFuseActive: fuseResult.globalFuseActive,
      fuseReason: fuseResult.fuseReason,
      fuseTimestamp: fuseResult.fuseTimestamp,
    });
  },

  updateSensorTemp: (sensorId: string, temp: number) => {
    const state = get();
    const sensor = state.sensors[sensorId];
    if (!sensor) return;
    const now = Date.now();
    const hist = [...sensor.tempHistory, { t: now, v: temp }];
    while (hist.length > 0 && now - hist[0].t > 60 * 1000) hist.shift();
    set(prev => ({
      sensors: {
        ...prev.sensors,
        [sensorId]: { ...prev.sensors[sensorId], currentTemp: temp, tempHistory: hist },
      },
    }));
    setTimeout(() => get().tickTemperature(), 0);
  },

  addPowerPlan: (plan) => {
    const id = `PLAN-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set(prev => ({
      powerPlans: [...prev.powerPlans, { ...plan, id }],
    }));
  },

  updatePowerPlan: (id, patch) => {
    set(prev => ({
      powerPlans: prev.powerPlans.map(p => p.id === id ? { ...p, ...patch } : p),
    }));
    setTimeout(() => get().evaluatePeakShaving(), 0);
  },

  removePowerPlan: (id) => {
    set(prev => ({
      powerPlans: prev.powerPlans.filter(p => p.id !== id),
    }));
    setTimeout(() => get().evaluatePeakShaving(), 0);
  },

  setSimHour: (h) => {
    const state = get();
    const oldHour = state.simHour;
    const oldPlan = getActivePlan(state.powerPlans, oldHour);
    set({ simHour: h });
    setTimeout(() => {
      const s = get();
      const newPlan = getActivePlan(s.powerPlans, h);
      const now = Date.now();
      let extraLogs: PeakShavingLog[] = [];
      if (oldPlan?.id !== newPlan?.id) {
        if (newPlan) {
          extraLogs.push({
            id: `ENTER-${now}-${Math.random().toString(36).slice(2, 7)}`,
            timestamp: now,
            type: 'plan-enter',
            message: `🟠 进入削峰时段 [${newPlan.name}] ${newPlan.startHour}:00-${newPlan.endHour}:00, 上限 ${newPlan.powerLimitKW}KW`,
          });
        }
        if (oldPlan) {
          extraLogs.push({
            id: `EXIT-${now}-${Math.random().toString(36).slice(2, 7)}`,
            timestamp: now,
            type: 'plan-exit',
            message: `🔵 退出削峰时段 [${oldPlan.name}]`,
          });
        }
      }
      get().evaluatePeakShaving(extraLogs);
    }, 0);
  },

  evaluatePeakShaving: (extraLogs?: PeakShavingLog[]) => {
    const state = get();
    const now = Date.now();
    const plan = getActivePlan(state.powerPlans, state.simHour);
    let newDevices = { ...state.devices };
    let newLogs: PeakShavingLog[] = extraLogs ? [...extraLogs] : [];
    let newShedIds: string[] = [...state.shedDeviceIds];

    if (plan) {
      const planDevices = getDevicesInGroups(newDevices, GROUP_DEVICE_MAP, plan.deviceGroupIds);
      const shedResult = tryShedNonCore(newDevices, planDevices, plan.powerLimitKW, now);
      newDevices = shedResult.newDevices;
      newLogs.push(...shedResult.logs);
      newShedIds = [...new Set([...newShedIds.filter(id => newDevices[id]?.status === DeviceStatus.BLOCKED), ...shedResult.shed])];

      const restoreResult = restoreShedDevices(newDevices, plan.powerLimitKW, planDevices, now);
      newDevices = restoreResult.newDevices;
      newLogs.push(...restoreResult.logs);
      newShedIds = newShedIds.filter(id => newDevices[id]?.status === DeviceStatus.BLOCKED);
    } else {
      const allGroups = Object.keys(GROUP_DEVICE_MAP);
      const allPlanDevices = getDevicesInGroups(newDevices, GROUP_DEVICE_MAP, allGroups);
      const restoreResult = restoreShedDevices(newDevices, 99999, allPlanDevices, now);
      newDevices = restoreResult.newDevices;
      newLogs.push(...restoreResult.logs);
      newShedIds = newShedIds.filter(id => newDevices[id]?.status === DeviceStatus.BLOCKED);
    }

    const snapshot = buildPowerSnapshot(newDevices, plan, GROUP_DEVICE_MAP, newShedIds);
    const newAlerts = [...state.alerts];
    if (snapshot.isOverLimit) {
      const existing = newAlerts.find(a => a.level === 'warning' && a.message.includes('功率'));
      if (!existing) {
        newAlerts.unshift({
          id: `POWER-ALERT-${now}`,
          timestamp: now,
          deviceId: '',
          sensorId: '',
          level: 'warning',
          message: `⚠️ 功率超限: 当前 ${snapshot.totalPowerKW.toFixed(1)}KW / 上限 ${snapshot.limitKW}KW`,
          acknowledged: false,
        });
      }
    }

    set({
      devices: newDevices,
      powerSnapshot: snapshot,
      peakShavingLogs: [...newLogs, ...state.peakShavingLogs].slice(0, 200),
      shedDeviceIds: newShedIds,
      alerts: newAlerts.slice(0, 100),
    });
  },

  clearPeakShavingLogs: () => {
    set({ peakShavingLogs: [] });
  },
}));
