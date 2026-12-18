import { compilerImage, compilerPlatform } from "../src/compiler/container";

await Bun.$`docker build --pull --platform ${compilerPlatform} -t ${compilerImage} docker`;
