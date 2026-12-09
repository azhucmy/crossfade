/**
 * 导出层多语言测试
 *
 * 导出（文本 / Word / PDF）不走 React，是最容易漏掉 i18n 的一层：
 * 界面切了语言，导出的交接单却还是中文，用户很难察觉。
 *
 * 这里直接调用导出层的纯函数，校验三种语言下的产出。
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { enhanceToText, handoffToText } from '../../src/modules/exporter'
import { buildPdfHtml, buildWordParagraphs } from '../../src/modules/exporter/formats'
import type { EnhanceResult, HandoffDoc } from '../../src/schemas'

/** 任一汉字 */
const CJK = /[\u4e00-\u9fa5]/

/** 简体特有字（这些字在繁体中文里写法不同） */
const SIMPLIFIED_ONLY = new Set(
  (
    '这为义个开发选语汇总进创删认确数据显隐压缩详简适检验试错误败责传输边达运过还远连递迁阵陈险预领额风飞饭马鱼鸟齐龙学电难题类颜页车轮转红级线组织结绝统绿编缘网罗书买乱亚产亿从们价会体儿关养单卖卫厂厅双变号后听员团园图圆场坏块声处备头奖妇宝实审写宽寻寿将层属岁币师带广应废异张强归当录怀态战户执扩扫扬护报拟挂挡挤挥损换摄摆摇敌断无旧时术机杀杂权条来极构标栏树样桥梦检楼欢残气汉汤沟没泪洁济涂涛温满滚灭灯灵灾炼烦烧热营爱独猪现疗疯监盘盖碍礼种积称稳穷竞笔筑筛签紧纯纲纳纵纷纸纹终绍绕绘给络继续维综缀罚职联聪肃肠肤肾肿胆胜胶脉脑脚脱腾艰艳艺节苏荡药获蓝虑虫补袭装见观规视觉触计订讨让训议记讲许论访证评识诉诊词译诗诚话诞询该说请诸读课谁调谈谋谢谱贝负财贤货质贫购贯贴贵贷贸费贺资赋赏赔赖赚赛赞赠赵跃践踪躯轨软轰轴轻载较辅辆辈辉输迟适逊遗邓邮郑邻酱酿采释针钉钟钢钥铃铅铜银铺链销锁锅键镇镜长门闪闭问闯闲间闷闹闻阁阅阶阴阳际陆隐雾静顶项顺须频颗饮饰饱饼馆驾骑骗鲁鲜鸡鸭鸿鹅鹏鹤麦黄齿龄' +
    '权条来极构标栏树样桥梦检楼欢残气汉汤沟没泪洁济涂涛温满滚灭灯灵灾炼烦烧热营爱独猪现疗疯监盘盖碍礼种积称稳穷竞笔筑筛签紧纯纲纳纵纷纸纹终绍绕绘给络继续维综缀罚职联聪肃肠肤肾肿胆胜胶脉脑脚脱腾艰艳艺节苏荡药获蓝虑虫补袭装见观规视觉触计订讨让训议记讲许论访证评识诉诊词译诗诚话诞询该说请诸读课谁调谈谋谢谱贝负财贤货质贫购贯贴贵贷贸费贺资赋赏赔赖赚赛赞赠赵跃践踪躯轨软轰轴轻载较辅辆辈辉输迟适逊遗邓邮郑邻酱酿采释针钉钟钢钥铃铅铜银铺链销锁锅键镇镜长门闪闭问闯闲间闷闹闻阁阅阶阴阳际陆隐雾静顶项顺须频颗饮饰饱饼馆驾骑骗鲁鲜鸡鸭鸿鹅鹏鹤麦黄齿龄'
  ).split(''),
)

/** 英文文案样本：模拟用户在英文界面下的输入 */
const EN_SAMPLE: EnhanceResult = {
  roleSetting: {
    roleName: 'Code Reviewer',
    positioning: 'Reviews pull requests for correctness',
    tone: 'Direct and concise',
    knowledgeScope: ['TypeScript', 'Testing'],
    keyPreferences: ['Prefer small commits'],
  },
  taskDescription: 'Review the change and list the risks',
  constraints: [
    {
      content: 'Always mention the test coverage',
      source: 'manual',
      preferenceId: 'p1',
      evidence: null,
    },
  ],
  outputFormat: 'Bullet points with one example each',
  expectedDeliverable: 'A short review comment',
  confidence: 0.82,
}

const EN_HANDOFF: HandoffDoc = {
  roleSetting: {
    roleName: 'Code Reviewer',
    positioning: 'Reviews pull requests for correctness',
    tone: 'Direct and concise',
    keyPreferences: ['Prefer small commits'],
  },
  background: 'We reviewed the change and agreed on the follow-up',
  completed: ['Fixed the null check', 'Added a regression test'],
  decisions: [
    { decision: 'Use a factory function', reason: 'Keeps the call sites short' },
  ],
  rejectedApproaches: ['Inline object literals'],
  todos: [{ task: 'Open the follow-up PR', order: 1 }],
  terminologyNote: [{ zh: 'change', en: 'change' }],
  confidence: 0.8,
}

describe('导出层 · 随语言切换', () => {
  it('增强结果导出为英文时不含中文', () => {
    const text = enhanceToText(EN_SAMPLE, 'en')
    assert.ok(text.length > 0)
    assert.equal(CJK.test(text), false, `英文导出残留中文：\n${text}`)
  })

  it('交接单导出为英文时不含中文', () => {
    const text = handoffToText(EN_HANDOFF, 'en')
    assert.ok(text.length > 0)
    assert.equal(CJK.test(text), false, `英文导出残留中文：\n${text}`)
  })

  it('交接单导出为繁体时不残留简体', () => {
    const text = handoffToText(EN_HANDOFF, 'zh-TW')
    const simplified = [...text].filter((ch) => SIMPLIFIED_ONLY.has(ch))
    assert.deepEqual(
      simplified,
      [],
      `繁体导出残留简体：${simplified.join('')}`,
    )
  })

  it('简体检索不变（向后兼容：省略 locale 时按简体中文输出）', () => {
    const text = handoffToText(EN_HANDOFF)
    assert.ok(text.includes('交接单') || text.includes('背景'))
  })

  it('PDF 的 HTML 在英文下不含中文标签', () => {
    const html = buildPdfHtml(EN_HANDOFF, 'Handoff', 'en')
    assert.ok(html.includes('<!doctype html>'))
    // 去掉用户内容后，标签不应含中文
    const labels = html.replace(/>[^<>]*[\u4e00-\u9fa5][^<>]*</g, '><')
    assert.equal(CJK.test(labels), false, `PDF 标签残留中文：\n${labels}`)
    // html lang 应跟随界面语言
    assert.ok(html.includes('lang="en"'))
  })

  it('PDF 的 HTML 在繁体下不残留简体', () => {
    const html = buildPdfHtml(EN_HANDOFF, 'Handoff', 'zh-TW')
    assert.ok(html.includes('lang="zh-TW"'))
    const labels = html.replace(/>[^<>]*[\u4e00-\u9fa5][^<>]*</g, '><')
    const simplified = [...labels].filter((ch) => SIMPLIFIED_ONLY.has(ch))
    assert.deepEqual(simplified, [], `PDF 标签残留简体：${simplified.join('')}`)
  })

  it('用户自己写的中文内容保持原样（不被界面语言改写）', () => {
    const doc: HandoffDoc = {
      ...EN_HANDOFF,
      background: '我们评审了这次变更',
      terminologyNote: [{ zh: '变更', en: 'change' }],
    }
    const text = handoffToText(doc, 'en')
    assert.ok(text.includes('我们评审了这次变更'))
    assert.ok(text.includes('变更'))
    // 但界面自带的标签仍然是英文
    assert.ok(text.includes('[Background and goal]'))
  })

  it('Word 段落结构在英文下不含中文标签', () => {
    const paragraphs = buildWordParagraphs(EN_HANDOFF, 'en')
    assert.ok(paragraphs.length > 0)
    const texts = paragraphs
      .map((p) => (typeof p.text === 'string' ? p.text : ''))
      .filter(Boolean)
    for (const t of texts) {
      assert.equal(CJK.test(t), false, `Word 段落残留中文：${t}`)
    }
  })
})
