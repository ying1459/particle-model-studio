// One field list for the quick controls and portable effect settings.
export const FREE_LOOK_FIELDS = {
  smoke: {
    label:'烟雾',
    hint:'先留黑场，再从底部发射。侧风可正可负，起卷高度越高，烟柱保持笔直的距离越长。',
    fields: [
      ['particle-convection','enabled','烟雾对流','check'],
      ['particle-convection','rise','上升速度',0.1,2.4,0.01],
      ['particle-convection','breeze','侧风',-0.9,0.9,0.01],
      ['particle-convection','sway','摇曳',0,0.9,0.01],
      ['particle-convection','roll','翻卷',0,1.8,0.01],
      ['particle-convection','diffusion','扩散',0,1,0.01],
      ['particle-convection','transitionHeight','起卷高度',0,4,0.01],
      ['particle-convection','plumeWidth','旋涡半径',0.1,1.5,0.01],
      ['particle-convection','pulse','脉动',0,0.8,0.01]
    ]
  },
  motion: {
    label: '流场',
    hint: '旋转力为负时反转。球面约束只限制位置，不生成实体。数值改动后从起点重算。',
    fields: [
      ['particle-fluid','enabled','三维流体','check'],
      ['particle-fluid','gridSize','网格精度',{32:'32³ · 快速',48:'48³ · 标准',64:'64³ · 精细'}],
      ['particle-fluid','coupling','流体跟随',0,12,0.01],
      ['particle-fluid','stirring','搅动强度',0,3,0.01],
      ['particle-fluid','microCurl','细涡强度',0,0.5,0.001],
      ['particle-fluid','vorticity','涡量增强',0,20,0.1],
      ['particle-fluid','buoyancy','浮力',-3,3,0.01],
      ['particle-vortex','spin','旋转力',-6,6,0.01],
      ['return-vortex','spin','右侧旋转',-4,4,0.01],
      ['particle-feedback','drag','空气阻力',0,4,0.01],
      ['particle-feedback','timeScale','模拟倍速',0,3,0.05],
      ['particle-sphere','enabled','球面约束','check'],
      ['particle-sphere','radius','约束半径',0.01,6,0.01],
      ['particle-sphere','rimWidth','贴壁比例',0,1,0.01]
    ]
  },
  light: {
    label: '光迹',
    hint: '密度发光需要三维流体。下方「粒子外观」调点径与辉光。拖尾只在粒子运动时产生。',
    fields: [
      ['particle-render','blendMode','混合方式',{energy:'发光叠加',vapor:'柔雾累积',surface:'实体表面'}],
      ['particle-render','energyGain','叠加亮度',0,5,0.001],
      ['viewport-output','colorRetention','高光保色',0,1,0.01],
      ['particle-fluid','densityGlow','密度发光',0,6,0.01],
      ['source','evolution','光能演变',0,2,0.01],
      ['particle-trail','enabled','粒子拖尾','check'],
      ['particle-trail','style','拖尾样式',{ribbon:'连续光丝',points:'分离点迹'}],
      ['particle-trail','opacity','不透明度',0,1,0.01],
      ['particle-trail','size','宽度',0.1,2,0.01],
      ['particle-trail','samples','采样段数',1,8,1],
      ['particle-trail','interval','间隔 / 秒',0.005,0.25,0.005],
      ['particle-trail','strands','光丝上限',100,120000,100]
    ]
  }
};
