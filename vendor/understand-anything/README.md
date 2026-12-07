# Understand Anything — грамматики Tree-sitter

Ревизия [b861852dda79273bd9d2e01c3160d42e2df510d2](https://github.com/Egonex-AI/Understand-Anything/tree/b861852dda79273bd9d2e01c3160d42e2df510d2).
Условия лицензии Understand Anything находятся в `LICENSE`.

Сервис загружает локальную грамматику WASM при первом разборе соответствующего языка. Правила извлечения объявлений и подтверждённых зависимостей находятся в `src/server/map/` самого IZNAN. HTML разбирает parse5.

| Файл | Источник | SHA-256 |
|---|---|---|
| `tree-sitter-javascript.wasm` | `tree-sitter-javascript@0.25.0` | `5fb488d0cabb4775a594bab85682de5ad6ce83c0d6ac997a9f82dd084d571240` |
| `tree-sitter-typescript.wasm` | `tree-sitter-typescript@0.23.2` с исправлением аргументов типов и составных типов для `import("...").Type` | `dcea774c35888331dab369f956815f0643fb4f0155e0c797d4d1e243059bab56` |
| `tree-sitter-tsx.wasm` | `tree-sitter-typescript@0.23.2` с исправлением аргументов типов и составных типов для `import("...").Type` | `0a5addebb4cd659f0c1f69cb576b0887fa42586d515f3d5a3246422934ba9094` |
| `tree-sitter-python.wasm` | `tree-sitter-python@0.25.0` | `16108b50df4ee9a30168794252ab55e7c93bfc5765d7fa0aa3e335752c515f47` |
| `tree-sitter-go.wasm` | `tree-sitter-go@0.25.0` | `9504573f352b20be7f2f1911754d710622aedc15afff16d5ed8fb5645681aee7` |
| `tree-sitter-java.wasm` | `tree-sitter-java@0.23.5` | `4fdeac4ca6ca089f06c6f7e562abcac1733cd465728cc7031ebb73c2019122c4` |
| `tree-sitter-csharp.wasm` | `tree-sitter-c-sharp@0.23.5` с исправлениями идентификаторов целей атрибутов и создания объекта | `8367b4ddcbfc7e05d7cf843154fd6bee949e450f86433f37b53b979a40b15728` |
| `tree-sitter-c.wasm` | `tree-sitter-c@0.24.1` | `c852c2a85ebf2beb636aa3b0ef7f7e70458684d74f6741b20dcb296885bed9f9` |
| `tree-sitter-cpp.wasm` | `tree-sitter-cpp@0.23.4` | `174eb0deb75b2ec7881bcacda9f995648d8e683956e5c2267e69ab6dc503fcbf` |
| `tree-sitter-php.wasm` | `tree-sitter-php@0.24.2` | `d4df6a6ff08c87c3ec4f9cbb785fe09998a0cb570e03f57d7b19b3acfb146aa7` |
| `tree-sitter-bash.wasm` | `tree-sitter-bash@0.25.1` | `8292919c88a0f7d3fb31d0cd0253ca5a9531bc1ede82b0537f2c63dd8abe6a7a` |
| `tree-sitter-hcl.wasm` | `@tree-sitter-grammars/tree-sitter-hcl@1.2.0` | `86bb80cd151bd3ab1e44ed431a9c1874978db31519c62055efb50f028a1d0118` |
| `tree-sitter-rust.wasm` | [tree-sitter-rust 0.24.2](https://github.com/tree-sitter/tree-sitter-rust/releases/tag/v0.24.2) | `24c89bd9252255e4aebbcbd7d2d308bd92c86dd95a130fdc80efa49577b8d738` |
| `tree-sitter-ruby.wasm` | `tree-sitter-ruby@0.23.1` | `09a96427d7c72f0613ed470cd9812223fc4a91d6a9c025c0235cc6bd59ff96f4` |
| `tree-sitter-kotlin.wasm` | `@tree-sitter-grammars/tree-sitter-kotlin@1.1.0` | `7009d69453bc8735e438b2818a633efb21c88f99782769abba60dffedfab73f7` |
| `tree-sitter-swift.wasm` | [tree-sitter-swift 0.7.3](https://github.com/alex-pinkus/tree-sitter-swift/releases/tag/0.7.3) | `0258a7ef17303a8079ffe0748b3583d59656b5c3e8653fca7b6451b3e6689eb2` |
| `tree-sitter-sql.wasm` | `tree-sitter-sqlite3@0.1.0`, ABI 15 | `ace6ae9922f2ee0f66bd300e3bbbcb451b9886d9f75668bbe2594fe066e5e57c` |

Для пакетов из реестра npm целостность архивов сверена с `dist.integrity`. Файл C# в исходном архиве называется `tree-sitter-c_sharp.wasm`. Все контрольные суммы в таблице относятся к поставляемым WASM. Тексты лицензий лежат рядом в `grammars/`. Грамматика HCL распространяется под Apache-2.0, SQLite передана в общественное достояние с CC0 1.0 в качестве резервного правового механизма, остальные перечисленные грамматики распространяются под MIT.

Swift получен из релиза разработчика. [Лицензия Swift](https://raw.githubusercontent.com/alex-pinkus/tree-sitter-swift/b8b22bffbb3441780e6471665bacfb263741c86a/LICENSE)

### Сборка грамматик TypeScript и TSX

Исходный npm-архив `tree-sitter-typescript@0.23.2` имеет SHA-256 `0fdf63c35930a75885145d75ee63cb879da2d49db9bfe454bd8e60b08ba778a1` (зависимость для генерации — `tree-sitter-javascript@0.23.1`). Патч `grammars/typescript-import-type-arguments.patch` разрешает аргументы типов `optional($.type_arguments)` у `import("pkg").Type<T>` и переносит `import("pkg").Type` в `primary_type`, чтобы корректно разбирались массивы, объединения и `keyof` над `import(...)`-типами. [Архив исходников](https://registry.npmjs.org/tree-sitter-typescript/-/tree-sitter-typescript-0.23.2.tgz)

В корне распакованного пакета применить патч, затем в каждом каталоге `typescript` и `tsx` выполнить `tree-sitter generate` с CLI 0.26.5 и собрать WASM с Zig 0.15.2 и `rust-lld` аналогично C#, указав `--export=tree_sitter_typescript` и `--export=tree_sitter_tsx`.

### Сборка грамматики C#

Исходный npm-архив `tree-sitter-c-sharp@0.23.5` имеет SHA-256 `dde5d56fe441a7d64616462c8d741ab4af7874484de6aa74548ac5770c50c414`. Патч `grammars/csharp-attribute-identifiers.patch` разрешает слова целей атрибутов в роли обычных идентификаторов и сохраняет разбор самих атрибутов. Для создания объекта обязательны аргументы конструктора или инициализатор. Это сохраняет запятую между аргументами типа внутри обобщённого конструктора. [Архив исходников](https://registry.npmjs.org/tree-sitter-c-sharp/-/tree-sitter-c-sharp-0.23.5.tgz)

В корне пакета применить патч и выполнить `tree-sitter generate` с CLI 0.26.5. Сборка использует Zig 0.15.2 и rust-lld 23.1.1. Переменная `ZIG_LIB` указывает на каталог `lib` поставки Zig.

```sh
for name in parser scanner; do
  zig -cc1 -triple wasm32-unknown-wasi -emit-obj -mrelocation-model pic -pic-level 2 \
    -fvisibility=hidden -isystem "$ZIG_LIB/include" -isystem "$ZIG_LIB/libc/include/wasm-wasi-musl" \
    -isystem "$ZIG_LIB/libc/include/generic-musl" -DNDEBUG -Isrc -O2 -o "$name.o" "src/$name.c"
done
rust-lld -flavor wasm --shared --no-entry --export=tree_sitter_c_sharp --allow-undefined --strip-all \
  -o tree-sitter-csharp.wasm parser.o scanner.o
```

### Сборка грамматики SQLite

Использованы файлы `src/parser.c`, `src/scanner.c` и заголовки из опубликованного npm-архива `tree-sitter-sqlite3@0.1.0`. Его SHA-512 в формате npm — `sha512-EeWAuaxcGgJ5SL/wPp19aIzjogALWVOdRTYHojwRl/3sunSVeENLrcWGFAQqLOvgto8pimXF5gt35HxeTPJVrg==`. В архиве присутствует `LICENSE`, его копия хранится рядом с WASM. [Архив исходников](https://registry.npmjs.org/tree-sitter-sqlite3/-/tree-sitter-sqlite3-0.1.0.tgz)

Из корня распакованного пакета выполнить с Zig 0.14.1 и LLD 23.1.1 (rust-lld, LLVM `1b9c0d5ff9bb`):

```sh
zig cc -target wasm32-wasi -O2 -fPIC -fno-stack-protector -Isrc -c src/parser.c -o parser.o
zig cc -target wasm32-wasi -O2 -fPIC -fno-stack-protector -Isrc -c src/scanner.c -o scanner.o
rust-lld -flavor wasm --shared --no-entry --export=tree_sitter_sqlite3 --allow-undefined --strip-all -o tree-sitter-sql.wasm parser.o scanner.o
```

SHA-256 собранного файла указан в таблице. Сборка грамматики нужна только для проверки происхождения или обновления поставляемого WASM.
