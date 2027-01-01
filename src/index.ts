import type { Context } from 'cordis'
import { Schema } from '@auto-mas/plugin-sdk/server/schema'
import { text, ui, type Feature, type FeatureRuntime } from '@auto-mas/plugin-sdk/server/features'
import { network } from '@auto-mas/plugin-sdk/server/network'
import { QqBot } from './lib/notifications/qqbot.ts'
import type { NotificationService } from '@auto-mas/plugin-sdk/server/notifications/service'
import type { SettingsService } from '@auto-mas/plugin-sdk/server/settings'
import type { Component } from '@auto-mas/plugin-sdk/server/ui'

const id = 'notification-qqbot'
const route = '/settings/qqbot'
const appId = Schema.string().description('手动配置的机器人 AppID')
const clientSecret = Schema.string().role('secret').description('手动配置的机器人 ClientSecret')
const Config = Schema.intersect([
  Schema.object({
    mode: Schema.union(['qr', 'manual'] as const).default('qr').description('机器人授权方式'),
    direct: Schema.boolean().default(true).description('发送至 QQ 单聊'),
    userOpenId: Schema.string().default('').description('手动配置单聊目标的用户 OpenID'),
    groupOpenIds: Schema.array(Schema.string()).default([]).description('群聊目标的群 OpenID 列表'),
  }),
  Schema.union([
    Schema.object({ mode: Schema.const('qr').default('qr'), appId: appId.default(''), clientSecret: clientSecret.default('') }),
    Schema.object({ mode: Schema.const('manual').required(), appId: appId.required(), clientSecret: clientSecret.required() }),
  ]),
])

export default function createFeature({ dataDir, database, publish }: FeatureRuntime): Feature {
  return { id, name: 'QQ 官方机器人通知', description: '通过 QQ 官方机器人向单聊或群聊发送通知', component: {
    Config, inject: ['mas.notifications', 'mas.network'], async apply(ctx: Context, config: ReturnType<typeof Config>) {
      // 关闭动作在打开之前就登记，启动途中停用插件时资源照样归还。
      let opening: Promise<QqBot> | undefined
      ctx.effect(() => async () => { await opening?.then(opened => opened.close(), () => {}) })
      const bot = await (opening = QqBot.open(dataDir, database, config, network(ctx).fetch))
      const notifications = ctx.get('mas.notifications') as NotificationService
      notifications.register(ctx, { id, label: 'QQ 官方机器人', capabilities: { format: 'text', maxTitle: 100, maxBody: 1399 },
        recipient: { label: '群 OpenID', placeholder: '留空发给渠道配置的目标，单聊写成 user:用户 OpenID' },
        unavailable: () => {
          const state = bot.status()
          return (state.mode === 'qr' ? state.paired : state.manual) ? undefined : '请扫码绑定 QQ 官方机器人或完成手动配置'
        },
        send: (message, { signal, recipient }) => bot.send(message, signal, recipient) })
      ctx.inject(['mas.ui'], scope => {
        const components: Component[] = [{ type: 'choices', title: 'QQ 官方机器人', items: [
          { label: '管理 QQ 官方机器人', href: route, description: '扫码绑定、查看连接配置或发送测试通知' },
        ] }]
        ui(scope).panel(scope, id, components)
        ui(scope).scope(scope, { id, path: route, title: 'QQ 官方机器人', parent: '/settings', nav: false,
          view: 'builtin:notification-qqbot', links: [{ label: '手动配置及接收目标', href: '/settings?tab=notifications' }], components: [],
        }, { 'notification-qqbot.status': () => bot.status() }, {
          'notification-qqbot.start': () => bot.start(),
          'notification-qqbot.poll': async input => {
            const result = await bot.poll(text(input, 'id', '扫码会话'))
            if (result.status === 'paired') {
              ctx.logger(id).info('已绑定 QQ 官方机器人')
              publish()
            }
            return result
          },
          'notification-qqbot.cancel': input => bot.cancel(text(input, 'id', '扫码会话')),
          'notification-qqbot.unbind': async input => {
            if (input.confirmed !== true) throw new Error('请确认解绑')
            await bot.unbind()
            ctx.logger(id).info('已解绑 QQ 官方机器人')
            publish()
          },
          'notification-qqbot.test': () => notifications.test(id),
        })
        scope.inject(['mas.settings'], settingsScope => {
          const settings = settingsScope.get('mas.settings') as SettingsService
          settings.section(settingsScope, 'notifications', { title: '通知', order: 10, components: [
            ...components,
            { type: 'plugin-config', title: 'QQ 官方机器人配置', fixed: { id } },
          ] })
        })
      })
    },
  } }
}
