// Editable sample projects are ordinary recipes. Only the documentation
// and release builder know these names. No renderer loads this collection.
export const collection=[
  {
    dir:'01_潮汐泳馆',title:'潮汐泳馆',type:'空间 / 浮力',recipe:'gallery',
    kits:['structure','arcade','furniture'],video:true,glb:true,looks:'daylights',
    text:'球沿滑道滚动，离轨后落入水面。池底的泳道线、窗外的树影与水上的倒影各自独立。',
    steps:['按 Ctrl+F 搜索「瓷面滑道」，展开「被引用 5」。','跳到「随轨立柱」→ 造型 → 沿线数量，把 4 改成 5。','撤销后看 F114–124，检查滑行、入水和波纹。']
  },{
    dir:'02_星仪展厅',title:'星仪展厅',type:'组件 / 投影',recipe:'ornament',
    kits:['arcade'],video:true,glb:true,
    text:'和泳馆共用拱窗组件。花窗和地面投影读取同一份矢量图，不需要两套素材。',
    steps:['选中彩色窗面，到「造型」打开「编辑贴花」。','修改一个图层的填色，查看窗面和地砖。','在「环境」中移动投影灯，比较彩光落点。']
  },{
    dir:'03_丝绸及碰撞',title:'丝绸及碰撞',type:'柔体 / 接触',recipe:'drape',video:true,glb:true,
    text:'一片带金线的缎面落在运动的金属球上。局部形变由重力、接触与摩擦解算。',
    steps:['选中「真丝 · 神经辅助」，切到「物理」。','调高抗弯或改变风向，回首帧重播。','切换解算器观察褶皱，不必重新制作球体轨迹。']
  },{
    dir:'04_双点牵引',title:'双点牵引',type:'牵引 / 体积',recipe:'pull',video:true,glb:true,
    text:'两颗独立运动的牵引球拉动布角。右侧弹性体落地并变形，背景投影随距离变软。',
    steps:['选中青色缎面，打开「物理」查看两个牵引区域。','修改一颗金球的运动终点，观察两角受力差。','调主光半径，检查贴地处与远端阴影的差别。']
  },{
    dir:'05_参数风扇',title:'参数风扇',type:'参数 / 联动',recipe:'fan',kits:['rotor'],video:true,glb:true,
    text:'叶片由一条轮廓生成，数目和环形夹角联动。外罩与底座由截面旋转成形。',
    steps:['搜索 wheel，打开「造型」。','调整叶片数与倾角，观察轮毂和网罩。','选「导出单件」，即可带到另一个工程复用。']
  },{
    dir:'06_三叶变体',title:'三叶变体',type:'差量 / 续改',recipe:'fan-edit',base:4,video:true,glb:true,
    text:'沿用上一份工程，四叶改成三叶，网罩由 56 根改成 32 根。机位与背景也只提交差量。',
    steps:['对比 05 和 06 中的叶片及网罩。','打开 plan.json，它只列出了本次改动。','修改一个数字，指定原始底稿另存下一版。']
  },{
    dir:'07_矢量扣板',title:'矢量扣板',type:'SVG / 实体',recipe:'outline',svg:'plate=outline.svg',glb:true,
    text:'从一个 SVG 构造带三个通孔的实体，窄边限制倒角半径。转到侧面可检查真实厚度。',
    steps:['选中扣板 → 造型 → 绘制截面。','移动内孔节点，预览后点「应用」。','试着将这件静态几何复制到粒子工作区。']
  },{
    dir:'08_风蚀白瓷',title:'风蚀白瓷',type:'感应 / 时间曲线',recipe:'ink-vessel',video:true,glb:true,
    text:'白瓷瓶的外壁随触点化为微尘。第 97 至 131 帧，离面颗粒停在半空，摄影机与云海仍在运动。',
    steps:['进入「建模」，跳到第 119 帧，点「节点」查看镜头关系。','在「镜头 → 时间与光影曲线」中调整感应回放时间。','切换到「感应」，清除已录轨迹后在瓶身停留，再移开指针。']
  }
];
export function shotArgs(item,base,examples,dest){
  const args=['@'+examples+'/'+item.recipe+'.json'];
  if(item.base!=null)args.push('--project',base+'/'+collection[item.base].dir+'/scene.pms');
  for(const kit of item.kits||[])args.push('--kit',examples+'/'+kit+'.pmskit');
  if(item.svg)args.push('--svg',item.svg.replace('=','='+examples+'/'));
  if(item.looks)args.push('--looks',examples+'/'+item.looks+'.json');
  args.push('--out',dest);
  if(item.video)args.push('--video');
  if(item.glb)args.push('--glb');
  return args;
}
