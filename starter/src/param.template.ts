// McRemote Starter 接続設定テンプレート (Git管理対象)
// 使い方: `cp src/param.template.ts src/param.ts` でコピーし、接続したいサーバーの行だけコメント(//)を外します。
// 最新の公開接続先は https://mc-remote.com/ を確認してください。
//
// Usage: copy to `src/param.ts` (`cp src/param.template.ts src/param.ts`), then uncomment your target server.

// 1. ローカルの Paper サーバー（既定 / Local Paper server, default）
export const HOST = '127.0.0.1';
export const PORT = 25575;

// 2. ローカルの .NET 箱庭 / Python 箱庭（Local .NET sandbox / Python sandbox）
// export const HOST = '127.0.0.1';
// export const PORT = 25585;

// 3. 公式マイクラ箱庭（Official Minecraft sandbox, protocol 24.0.0）
// export const HOST = 'sb.mc-remote.com';
// export const PORT = 25575;

// 4. 公式 .NET 箱庭（Official .NET sandbox, protocol 24.0.0）
// export const HOST = 'dotnet-sb.mc-remote.com';
// export const PORT = 25586;

// 建築原点 [x, y, z]。undefined のときはサーバーの既定（minecraft:overworld / [200, 0, 200]）を使います。
// Build origin [x, y, z]. Leave `undefined` to use the server default (`[200, 0, 200]`).
export const BUILD_ORIGIN: readonly [number, number, number] | undefined = undefined;
