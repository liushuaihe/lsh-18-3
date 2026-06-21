import { TopBar } from '@/components/TopBar/TopBar';
import { DevicePanel } from '@/components/DevicePanel/DeviceGroup';
import { TempMonitor } from '@/components/TempMonitor/TempMonitor';
import { AlertPanel } from '@/components/AlertPanel/AlertPanel';
import { FuseBanner } from '@/components/AlertPanel/FuseBanner';
import { DependencyView } from '@/components/DependencyTree/DependencyView';
import { PeakShavingPanel } from '@/components/PeakShavingPanel/PeakShavingPanel';
import { useTemperatureSimulation } from '@/hooks/useTemperatureSimulation';
import { useMonitorStore } from '@/store/useMonitorStore';
import { DEVICE_GROUPS } from '@/data/mockData';

export default function Home() {
  useTemperatureSimulation();
  const { alerts, visualFlash } = useMonitorStore();

  return (
    <div className={`w-screen h-screen flex flex-col bg-cyber-bg overflow-hidden relative
      ${visualFlash === 'fault' ? 'flash-fault' : ''}
      ${visualFlash === 'fuse' ? 'flash-fuse' : ''}
    `}>
      <div className="absolute inset-0 pointer-events-none cyber-grid opacity-30" />
      <div className="absolute inset-0 pointer-events-none bg-noise" />

      <TopBar />

      <div className="flex-1 flex overflow-hidden relative z-10">
        <div className="w-[38%] xl:w-[40%] h-full border-r border-cyber-line/70 flex flex-col bg-cyber-bg/60">
          <div className="flex-1 min-h-0 p-3 pb-2 border-b border-cyber-line/50">
            <DevicePanel groups={DEVICE_GROUPS} />
          </div>
          <div className="flex-1 min-h-0 p-3 pt-2">
            <PeakShavingPanel />
          </div>
        </div>

        <div className="flex-1 h-full flex flex-col gap-4 p-4 bg-cyber-bg/50">
          <FuseBanner />

          <div className="flex-1 grid grid-rows-[1fr_auto] gap-4 min-h-0">
            <div className="flex-1 min-h-0 overflow-hidden">
              <TempMonitor />
            </div>
            <div className="flex-shrink-0 h-[34%] min-h-[180px] grid grid-cols-2 gap-4">
              <div className="min-h-0 overflow-hidden">
                <DependencyView />
              </div>
              <AlertPanel alerts={alerts} />
            </div>
          </div>
        </div>
      </div>

      <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-gradient-to-r from-transparent via-cyber-cyan/50 to-transparent pointer-events-none" />
      <div className="absolute top-14 left-0 w-0.5 bottom-0 bg-gradient-to-b from-cyber-cyan/40 via-transparent to-cyber-cyan/40 pointer-events-none" style={{ left: '40%' }} />
    </div>
  );
}
