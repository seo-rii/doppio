import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

// Corretto 25.0.3.9.1, stock java.lang.classfile, no class definitions.
// Each independent input hash covers the entire array, including truncation and trailing data.
// Rows fix id, SHA-256, first failing accessor and exception class, byte/model outcomes,
// and the exact ordered stock diagnostics. The native run must reproduce all six columns.
const catalogue = [
  ["valid","3fc722afa2593c3d2fa907355e4dd099e596522338c098544fdc9c87637ada29","ok","errors-0","errors-0",[]],
  ["major-0","aacbbc43f6da79780eef3a0f5f83a4529eb4ae17ec8ed46cc2232fd1fbcc9256","ok","errors-1","errors-1",["Inference verification is not supported"]],
  ["major-44","ee51e8b449bb092cfb395452246bf9edd654f3e0d94c810960507a6e55b06206","ok","errors-1","errors-1",["Inference verification is not supported"]],
  ["major-45","854cc0529f3f07e806169ab4a7f0c40fc34dac5eb21b8f1d0223c2fd6b341e81","ok","errors-1","errors-1",["Inference verification is not supported"]],
  ["major-49","5eb6abe6f8d9e59ac6c5c0d9eebb5a1a17be7666f789a289cd8e1abe6039a26b","ok","errors-1","errors-1",["Inference verification is not supported"]],
  ["major-50","a2a759c4d1254a571bb47e46f35684a1139ff8ce022a94d2dd55f05c228001a5","ok","errors-0","errors-0",[]],
  ["major-69","3fc722afa2593c3d2fa907355e4dd099e596522338c098544fdc9c87637ada29","ok","errors-0","errors-0",[]],
  ["major-70","5c503c859b58131e123abe05f575ec864b8fc4e4c274185cbcdd2231dae77a09","parse-java.lang.IllegalArgumentException","errors-1","parse-java.lang.IllegalArgumentException",["Unsupported class file version: 70"]],
  ["major-65535","42c11481311d80fe1440936c04305d236b7a66f9c5e3cacb4dc58ca90853bd51","parse-java.lang.IllegalArgumentException","errors-1","parse-java.lang.IllegalArgumentException",["Unsupported class file version: 65535"]],
  ["minor-1","7b7ce2140424aa075c30197598cca11b5a2973b80947de1c7731a863b3c97cdb","ok","errors-0","errors-0",[]],
  ["minor-3","f71ef83a50aa2ee29ef39954374fb48b3da4eee644f56234e1b270e5a50c9478","ok","errors-0","errors-0",[]],
  ["minor-65534","bf5422aa21c74dd5260bca4c814bf35bf04f95571dca3bb392d14e86e67f7158","ok","errors-0","errors-0",[]],
  ["minor-65535","86df45e0dea1efe525cd8e4cf1c071b790320b791cad11a7db5260ad5a461a12","ok","errors-0","errors-0",[]],
  ["size-0","e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855","parse-java.lang.IllegalArgumentException","errors-1","parse-java.lang.IllegalArgumentException",["Bad magic number"]],
  ["size-3","2b0e098941abc27421ab0f0ea9d7ec6429845bea8e5f43041317074b85d8ebc9","parse-java.lang.IllegalArgumentException","errors-1","parse-java.lang.IllegalArgumentException",["Bad magic number"]],
  ["size-7","0815200534d2228b55bf5365aea6295d44d4ae913c1f348ab2373a3db50ada9e","parse-java.lang.IllegalArgumentException","errors-1","parse-java.lang.IllegalArgumentException",["Reading beyond classfile bounds"]],
  ["size-9","9a4e0167d07826ef7c05f4bb4f44a5cfb9a6398997ced52a37b93aeec4cc02cb","parse-java.lang.IllegalArgumentException","errors-1","parse-java.lang.IllegalArgumentException",["Reading beyond classfile bounds"]],
  ["size-10","e5596f3cb800db47a4443a2106eac05a1db702557c3b598721e1fee409a1d6e0","parse-java.lang.IllegalArgumentException","errors-1","parse-java.lang.IllegalArgumentException",["Reading beyond classfile bounds"]],
  ["size-12","ce888cd021300f47b755f4bfb120c0ef918887c7c0a52b2a9bf4fe38422e2866","parse-java.lang.IllegalArgumentException","errors-1","parse-java.lang.IllegalArgumentException",["Reading beyond classfile bounds"]],
  ["size-14","3203bdbc73f9f3d645fcefa2c6ee77f8ed5523f9cdf5a0c2e92fda2101fd2858","parse-java.lang.IllegalArgumentException","errors-1","parse-java.lang.IllegalArgumentException",["Reading beyond classfile bounds"]],
  ["size-166","0545748a78feb542a5304c3f665e10f393aefa86362431f3ce85c66f2ad5c0e8","parse-java.lang.IllegalArgumentException","errors-1","parse-java.lang.IllegalArgumentException",["Reading beyond classfile bounds"]],
  ["size-189","314360d02d404914f82f4255277f4e4b5f4a6a2c48193af709ca7ed70728bd71","parse-java.lang.IllegalArgumentException","errors-1","parse-java.lang.IllegalArgumentException",["attribute Code too big to handle"]],
  ["size-199","676004ff02b0de1549d1e012c998c34b802622945c4cc91df8baef14c4c2ea79","attributes-java.lang.IllegalArgumentException","errors-1","errors-1",["attribute SourceFile too big to handle"]],
  ["size-201","17fe42ece6308a2fbd4226fb17c925d0aed62c3e368c9c0f0ad43b4d2940f8b7","ok","errors-0","errors-0",[]],
  ["invalid-byte-0","fe47cde550ae2d711b6d4176787b1f45b5c20eae3f51dccc9865879ce1c17cb8","parse-java.lang.IllegalArgumentException","errors-1","parse-java.lang.IllegalArgumentException",["Bad magic number"]],
  ["invalid-byte-9","81bf29cb6418bf1fb92408ac2b38cd0f39bb5d833716ecbba65e51cf875c8d52","parse-java.lang.IllegalArgumentException","errors-1","parse-java.lang.IllegalArgumentException",["Reading beyond classfile bounds"]],
  ["invalid-byte-10","6135482521c5227f1dc1aa43bf680b10eac6ab576f3cae7bfe8c79d22708fcab","parse-java.lang.classfile.constantpool.ConstantPoolException","errors-1","parse-java.lang.classfile.constantpool.ConstantPoolException",["Bad tag (0) at index (1) position (11)"]],
  ["invalid-byte-13","9868b91ca1be56e781f39c4396e06663dfbc9e3c1456c58b83760a463e8cf814","this-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["#1: malformed modified UTF8 around byte 13"]],
  ["unused-ref-0","b6ac26c9bf70c205cebb8b845fa771226617680383db64b9b709ac1a66194b6b","unusedEntry-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Bad CP index: 0"]],
  ["field-index-0","3859cdd16537818e436b5d5db41553843910bc2ff6c22481fd57dafa1b24f341","fieldName-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Bad CP index: 0"]],
  ["field-type-index-0","8645f1881098c542bfd99b27d7d2e40dbf6ea8513158927acdb9018abd69bc88","fieldType-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Bad CP index: 0"]],
  ["method-index-0","caccaf91406b8c7b6bb89b3f684c82fb8fc5b45fb66ec30f1d65310c40cf576b","methodName-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Bad CP index: 0"]],
  ["method-type-index-0","3ab7973c40bcdc1fc38d2312ef86622a62d70e5fdd4074640841e80b218b3e3f","methodType-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Bad CP index: 0"]],
  ["attribute-index-0","0e951f30708a3db0978ebb1286e2ab31720e54755f08267bfcc17d747a469502","attributes-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Bad CP index: 0"]],
  ["source-index-0","90858b23e2ef284ddc82159acf79c90e9eb8917c3fe8c03fb44e2762a5b37257","source-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Bad CP index: 0"]],
  ["unused-ref-2","d814236d95680eb9da1f27d1c6165393bf8f65cb3725bc575b76c7577b037cb9","unusedEntry-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Not a Utf8EntryImpl at index: 2"]],
  ["field-index-2","5405e7d23f519f8d4597d963fa6d27bbdf081d51cab8ef3211b991702cabd5fe","fieldName-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Not a Utf8Entry at index: 2"]],
  ["field-type-index-2","da53ccbec9f1c56bfaf149f89ecf9c0848b5564c3ce0b6f28c0c43dbeac1e16d","fieldType-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Not a Utf8Entry at index: 2"]],
  ["method-index-2","3d193582bb5b067b8f0c2ead1670df8830f0a6aa27bfefe30717125610f34da8","methodName-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Not a Utf8Entry at index: 2"]],
  ["method-type-index-2","5a7c0f3812514dff02334596d19380638be7fe471530490061f590a46a0d09a1","methodType-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Not a Utf8Entry at index: 2"]],
  ["attribute-index-2","6d61c4fa746a0d775a0075d193a7d7513f9f0f9bbbf60bb0b0ba438deda64b00","attributes-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Not a Utf8Entry at index: 2"]],
  ["source-index-2","28b375941238683337e3bbe0c63276ca63c58211f194c847385a5c7a215c16c8","source-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Not a Utf8Entry at index: 2"]],
  ["unused-ref-16","ba39e5e975f0ccb782cd9441ec5daa0d8286eebcb694fab55473543e5566d20e","unusedEntry-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Bad CP index: 16"]],
  ["field-index-16","128e24759afd14c5909c1f2a085db962115180975e5c0ac5e9c477f76581cb6b","fieldName-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Bad CP index: 16"]],
  ["field-type-index-16","b80338fbca3f8aefde3247f0c48605d5e83adb72d35e1fd94fe7a2027b3098cf","fieldType-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Bad CP index: 16"]],
  ["method-index-16","3b59582e04617742a335437669fc0278d9e178e3af5576caa12df783fc21efa6","methodName-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Bad CP index: 16"]],
  ["method-type-index-16","586a95668be99bef8bab8ac92ee671974ad8868ea4166e5522b942c379884810","methodType-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Bad CP index: 16"]],
  ["attribute-index-16","2e3a98b09b4755b56d7cf812beb6e85d5b4e5d84d9e88b3803635d49bf808d8d","attributes-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Bad CP index: 16"]],
  ["source-index-16","646cf9a2aae5006a79509b173e30d4955854c7126e0e43230c2523f94ddca2e7","source-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Bad CP index: 16"]],
  ["owner-0","e4849826a8964dbb445944a3de0854b56f521c62e4253e7206889ac15a126e51","this-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Bad CP index: 0"]],
  ["parent-0","a8c11a05eba3e615fd41f2b1899209dfaf682ac1042f8c1d8a0284358dafdde0","ok","errors-0","errors-0",[]],
  ["interface-0","5a26891857d0b8bdc4f2285a3c4f4a84f7eb70e72ff6183c86615cd5fdbc814a","interfaces-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Bad CP index: 0"]],
  ["owner-1","23346da488878b7bc3139fe7f7b780e6018f141571c0a7c5713426108455f564","this-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Bad tag (1) at index (1) position (10), expected ClassEntry"]],
  ["parent-1","51a9c1a1b4ea2fbc318ddf6d44ff9829a33675108b536fe31213a64d665a8eb4","super-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Not a ClassEntry at index: 1"]],
  ["interface-1","4f81b21c93ba981a7f30ecd94a283f6cecc2897fb76762b61f040bd88775c87e","interfaces-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Not a ClassEntry at index: 1"]],
  ["owner-16","f96ad34b393893dd34c7db663538dd488f7e8f2d397bfa473dc1efbf7d2103bb","this-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Bad CP index: 16"]],
  ["parent-16","3f88593519203f93c7237454741b8d3ee66cdd1c860307342c551b6bbcbf7043","super-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Bad CP index: 16"]],
  ["interface-16","be62b9a9a0e8d4acace8cced54f00091fb00bc07d253c13aec35da242c6c6362","interfaces-java.lang.classfile.constantpool.ConstantPoolException","errors-1","errors-1",["Bad CP index: 16"]],
  ["class-name-empty","7650fdd24544b80626487340981ed7c22a18ac4d214fe4364fb4f493cb5c1285","ok","errors-1","errors-1",["Invalid class name: "]],
  ["field-name-empty","9b884406a9a5ae48a7a396a27b25250e3ec52ae12e30e37d29f6d8f85a6fbf1a","ok","errors-1","errors-1",["Illegal field name  in class Probe"]],
  ["method-name-empty","dc23f7122f9b96b15b9e274887549626e20bec4d3856124c8cf17f01c5618901","ok","errors-1","errors-1",["Illegal method name  in class Probe"]],
  ["class-name-slash","5a6b25f6e4d7e9a75b3110cb9cc87f3e1939cf9bb5e56750790c85763806b012","ok","errors-0","errors-0",[]],
  ["field-name-slash","fa4c4af3e053891d765e28be83054369fc3682a98163f6cc409e2cc4f784b2c4","ok","errors-1","errors-1",["Illegal field name a/b in class Probe"]],
  ["method-name-slash","b4056b3921aa6dda3864c058e6d957a15820077e733117f5e16bfe192fec57a9","ok","errors-1","errors-1",["Illegal method name a/b in class Probe"]],
  ["class-name-dot","5cde95e79cc994fc27c1403267f91b5763a752e902e18283cc8f9686464bf5bf","ok","errors-1","errors-1",["Invalid class name: a.b"]],
  ["field-name-dot","6c76309bac2a04ff8d5de327895a4ed7815a7da8b51e603366831d8f46f26dc9","ok","errors-1","errors-1",["Illegal field name a.b in class Probe"]],
  ["method-name-dot","aff287d08ee39126436dc2bd449ce2698bf91e25f8aac534a62699b2473b56bb","ok","errors-1","errors-1",["Illegal method name a.b in class Probe"]],
  ["class-name-semicolon","c269d7315d7e322dd421e4ccfabb5dc7bdc50956cc384963b628e0f8ac9cf542","ok","errors-1","errors-1",["Invalid class name: a;b"]],
  ["field-name-semicolon","2c63b69b37be478220fecd9eabf1a29b6f238d4cdc54e68a6b661ddd0b05aa80","ok","errors-1","errors-1",["Illegal field name a;b in class Probe"]],
  ["method-name-semicolon","474a452f901d5fdcfcfa2aac46e2f2d99b19a4b303642bc3a689b17b3c959d61","ok","errors-1","errors-1",["Illegal method name a;b in class Probe"]],
  ["class-name-bracket","b6cff537b870941122a12451c66619a94da8804d8234380782606c1816d7dd7d","ok","errors-1","errors-1",["Invalid class name: a[b"]],
  ["field-name-bracket","31afea28cf85f1676e3ba3d0183388f2dde90b53ae31fb89722574184ad40514","ok","errors-1","errors-1",["Illegal field name a[b in class Probe"]],
  ["method-name-bracket","bec0931b27bff28e159d2ac3d6d19ab11b550b96c4c027f4a3d93326fcf73db4","ok","errors-1","errors-1",["Illegal method name a[b in class Probe"]],
  ["class-name-init","f137b681d2059fa1bf0b9f972a38eb7e43ed7d2a094c8593e77d39fa8f0d1d4f","ok","errors-0","errors-0",[]],
  ["field-name-init","db0a8f5cac03ed01e522655576b83d182155f5096a6639e5844c551de2764419","ok","errors-0","errors-0",[]],
  ["method-name-init","671ecd855ee3d7809b49e7f55c1700b9215770c42ab156ed56630a2243079791","ok","errors-0","errors-0",[]],
  ["class-name-clinit","8c654d8d1dfdbbe18746bd0879ddec14004135d504b1e6fb3b6f85a8922a2829","ok","errors-0","errors-0",[]],
  ["field-name-clinit","18de92c9612a227d5f1e33f0f3098b5e44e7d8f8ca14470ebe433e413a9a5076","ok","errors-0","errors-0",[]],
  ["method-name-clinit","5e28fdbfa36ec19e0bb39705d6debbfa00581deb7913dc098b2c45506c7714d3","ok","errors-0","errors-0",[]],
  ["class-name-angle","88dcb64ca5cd3d3449f0fd5949f63f220606c3c714e2c6281c98fed531bdf80d","ok","errors-0","errors-0",[]],
  ["field-name-angle","801650525ffe13f498afdb8873b146a3427c0b9c6ce3c800be45a5fdd25b321c","ok","errors-0","errors-0",[]],
  ["method-name-angle","4a522cb655fc74524e6129982c13fbb4813c094ee9b20f7ac6739c80442c6295","ok","errors-1","errors-1",["Illegal method name <x> in class Probe"]],
  ["class-name-right-angle","a930af744cbb1b045292a3bcc055f3fc5da8c90a8c967c5f510a1933bfb107ba","ok","errors-0","errors-0",[]],
  ["field-name-right-angle","0dc301c25e7a5e2d1b8fba6e6fb60a925cd9a90f20220c7cea4c594e584b28f3","ok","errors-0","errors-0",[]],
  ["method-name-right-angle","ad5410f7eccb315aa1990d4e024cb54cf12568fc31452fd88b63a1fd4002eb7b","ok","errors-1","errors-1",["Illegal method name a> in class Probe"]],
  ["class-name-left-angle","c783d5a08127ca0bd88937630f169fb592869717f8a97ea259effc74131d47d0","ok","errors-0","errors-0",[]],
  ["field-name-left-angle","d483f714860e71a7873d86fa43932eae7bf1dea2d80af67cd9942357e19a3f7c","ok","errors-0","errors-0",[]],
  ["method-name-left-angle","a2f441ee2cafba1d2fc65a22b88ebd0fb7d0e7122a8e9aa3f591a407bd2a804a","ok","errors-1","errors-1",["Illegal method name a< in class Probe"]],
  ["class-name-colon","eac88c67820ef8d90793973b85f0215ddb6ad5017900a884e41120d2db02a569","ok","errors-0","errors-0",[]],
  ["field-name-colon","4b706fa45360d1cda2c017a2726401f7f0964f2c712c9f3b1caf6267ad835537","ok","errors-0","errors-0",[]],
  ["method-name-colon","6172be5d473a109f83cc062d06eaad93844b52d4e96f7265efbafd1df01f2be0","ok","errors-0","errors-0",[]],
  ["class-name-space","760a6935ea3073eace5b38db8cc760753ba4105478f055466e6ff1bf5248c38c","ok","errors-0","errors-0",[]],
  ["field-name-space","10c6ca11cb6a85a2de1ce6a7e7afed44143dd1e5517a02087682f6492d64cc0e","ok","errors-0","errors-0",[]],
  ["method-name-space","f71ff2dc92dea705bdff03c073e7b4964cb6f4990d483953564625f8bbb5c1e8","ok","errors-0","errors-0",[]],
  ["field-descriptor-empty","a71c2520533795da315bf3a488f8b5c190857667eec7d07c29550d483a194c62","fieldSymbol-java.lang.IllegalArgumentException","errors-0","errors-0",[]],
  ["method-descriptor-empty","175c223f1674fb6bac79f82893baf3cf603fdbb3b93e8b660c13eb35d0c59213","methodSymbol-java.lang.StringIndexOutOfBoundsException","throw-java.lang.StringIndexOutOfBoundsException","throw-java.lang.StringIndexOutOfBoundsException",[]],
  ["field-descriptor-void","de0874e1c95b37e401ebafb0f69f72f6d0a668a3842c86f083394da794b3e4d4","ok","errors-0","errors-0",[]],
  ["method-descriptor-void","f993ced86758d47d59694294a98b93ecb2d7e1bdedbace821efe113d9a6e6041","methodSymbol-java.lang.IllegalArgumentException","errors-1","errors-1",["Bad method descriptor: V"]],
  ["field-descriptor-bad-tag","de602f81fd34ffe25002ebbea06e53a0ebfa528d5e03984f05fba1cd569d69a3","fieldSymbol-java.lang.IllegalArgumentException","errors-0","errors-0",[]],
  ["method-descriptor-bad-tag","bf33f7d729bf3a408aa6bf83d84b35cdf837702d9ae5c6ef70d95c116c72e6eb","methodSymbol-java.lang.IllegalArgumentException","errors-1","errors-1",["Bad method descriptor: Q"]],
  ["field-descriptor-long","d2ed2772b787d2b4e7a462cdaab09ece49b59a66d0fed42b9a26a47ccd816224","ok","errors-0","errors-0",[]],
  ["method-descriptor-long","3499e615a26e4cfca01ee68f4fa3784ddc7c4ac4ad431d007c67f6d3e49b3cf2","methodSymbol-java.lang.IllegalArgumentException","errors-1","errors-1",["Bad method descriptor: J"]],
  ["field-descriptor-array-void","9539e3c422842e5826822da558730407c16d68e937401f95d7c9029ca8e37995","fieldSymbol-java.lang.IllegalArgumentException","errors-0","errors-0",[]],
  ["method-descriptor-array-void","1cf1ca10345ee14df7ebc460c0df67ed08b3e248bfeb667d1adbb1e0a0da42e1","methodSymbol-java.lang.IllegalArgumentException","errors-1","errors-1",["Bad method descriptor: [V"]],
  ["field-descriptor-dot","7ff6d277f2f22e19322b2ad6ff866d7cf047d2420b6b66fcccfbcddb3ecc52c0","fieldSymbol-java.lang.IllegalArgumentException","errors-0","errors-0",[]],
  ["method-descriptor-dot","0d0b66182e2326cde6536150111618bbb36dd7485f37ea6a3b085a779b1e7eb6","methodSymbol-java.lang.IllegalArgumentException","errors-1","errors-1",["Bad method descriptor: Lx.y;"]],
  ["field-descriptor-no-args","a9d7eff29aa63686cc9b8d6d1d6722caa1ede77d8e7cffdde591922930c4112c","fieldSymbol-java.lang.IllegalArgumentException","errors-0","errors-0",[]],
  ["method-descriptor-no-args","3fc722afa2593c3d2fa907355e4dd099e596522338c098544fdc9c87637ada29","ok","errors-0","errors-0",[]],
  ["field-descriptor-int-arg","e0c9285298dc36746a90164a7c11d81f74e6b05a52717d17b9e0a282f9dfd433","fieldSymbol-java.lang.IllegalArgumentException","errors-0","errors-0",[]],
  ["method-descriptor-int-arg","4ea7b07ca95c3d8a33861c84ee64704d36e842ae8552bb5e501ea263c3f0b054","ok","errors-2","errors-2",["Arguments can't fit into locals in method Probe::run(int)","java.lang.ArrayIndexOutOfBoundsException: Index 0 out of bounds for length 0"]],
  ["field-descriptor-int-return","3c02f77a588a9b5df4524b431a3c2f2bccfe8fedaf675442a15219f3164040be","fieldSymbol-java.lang.IllegalArgumentException","errors-0","errors-0",[]],
  ["method-descriptor-int-return","0b779a51cd558982f5f817408cf7debcec61d871bd7752d9a9e5b73949f017af","ok","errors-1","errors-1",["Method expects a return value in p/Probe::run() @0"]],
  ["duplicate-interface","77686f39bf0070cc88c332aedf40a64f456036fad255f80561a7dd8555ff460f","ok","errors-1","errors-1",["Duplicate interface Serializable in class Probe"]],
  ["duplicate-field","7ea55fa6ba058bfb3bbe8119492f51376f09493bb62174cc07985a22c389dc8e","ok","errors-1","errors-1",["Duplicate field name field with signature I in class Probe"]],
  ["duplicate-method","8e2908c0208e17541ca98fb4ecbfdde7183ecce74a4a396fe46ee5ede56a463c","ok","errors-1","errors-1",["Duplicate method name run with signature ()V in class Probe"]],
  ["duplicate-source","8027b4fe83933b64f8c7f7dce4c4beffe836f10168793bd565c0224cb063f139","ok","errors-1","errors-1",["Multiple SourceFile attributes in class Probe"]],
  ["duplicate-unknown","b0b2a180d72b04b50c24fb088a1cca00e59bae35d8be71d2c74f08734f329a0a","ok","errors-0","errors-0",[]],
  ["duplicate-code","b543a5039283b2314469d54e35c45e787b0902515babfca35c62c89215b93d7c","ok","errors-1","errors-1",["Multiple Code attributes in method Probe::run()"]],
  ["missing-code","91f97e2570202579e82ae344b012928f3f84bcfd9cabd24475bc4d62cfae5b87","ok","errors-1","errors-1",["Missing Code attribute in p/Probe::run() @0"]],
  ["code-trailing","23e7b4fc446397cce9cc3e0c9858cd60e3a93ff2c8ae223ade066d29806eae33","ok","errors-1","errors-1",["Wrong Code attribute length in method Probe::run()"]],
  ["source-length-0","65683a628bbf7a12314ebd3858eb8d2180774421affc461be7e80a2171fc6cf4","source-java.lang.IllegalArgumentException","errors-1","errors-1",["Reading beyond classfile bounds"]],
  ["source-length-1","5eeaeda64fb26a30274f8460b0078fb5b05326c08312b1f1b6c99d3a5a9db9dd","source-java.lang.IllegalArgumentException","errors-1","errors-1",["Reading beyond classfile bounds"]],
  ["source-length-3","05051cfc731834b1a64553fd9edd9918e6d8de8654ea6ed5c9db093eefcf575b","ok","errors-1","errors-1",["Wrong SourceFile attribute length in class Probe"]],
  ["underflow","41a1767322661caada56ebd00dd9b1ef45aa619e77c0733a42890ddc2210c1d6","ok","errors-1","errors-1",["Operand stack underflow in p/Probe::run() @0"]],
  ["field-and-underflow","3257df0737e7cfd78edaee285afb3237ed755a4c66f218b49db1de613c7d0c00","ok","errors-2","errors-2",["Illegal field name a.b in class Probe","Operand stack underflow in p/Probe::run() @0"]],
  ["two-names-and-underflow","414270df92c465697ac00889ce6a14f8a19f3bd735067f139411e17d05b85e05","ok","errors-3","errors-3",["Illegal field name a.b in class Probe","Illegal method name a.b in class Probe","Operand stack underflow in p/Probe::a.b() @0"]],
  ["duplicates-names-and-underflow","0eea7d087c80691a04250b7328e15cc405d230f0cd817da6618a4bfeaf92458a","ok","errors-10","errors-10",["Duplicate interface Serializable in class Probe","Illegal field name a.b in class Probe","Duplicate field name a.b with signature I in class Probe","Illegal field name a.b in class Probe","Illegal method name a.b in class Probe","Duplicate method name a.b with signature ()V in class Probe","Illegal method name a.b in class Probe","Multiple SourceFile attributes in class Probe","Operand stack underflow in p/Probe::a.b() @0","Operand stack underflow in p/Probe::a.b() @0"]]
];
export const parserCases = Object.freeze(catalogue.map(([id,sha256,stage,bytes,model,messages]) =>
  Object.freeze({id,sha256,stage,bytes,model,messages:Object.freeze(messages)})));

const alternatives = new Map([
  ['#1: malformed modified UTF8 around byte 13', ['malformed modified UTF8 at index 1']],
  ['Bad tag (1) at index (1) position (10), expected ClassEntry', ['Wrong constant-pool entry type at 1']],
  ['Not a ClassEntry at index: 1', ['Wrong constant-pool entry type at 1']],
  ['Not a Utf8EntryImpl at index: 2', ['Wrong constant-pool entry type at 2']],
  ['Not a Utf8Entry at index: 2', ['Wrong constant-pool entry type at 2']],
  ["Arguments can't fit into locals in method Probe::run(int)", ["Arguments can't fit into locals in method run"]],
  ['java.lang.ArrayIndexOutOfBoundsException: Index 0 out of bounds for length 0', ['Local exceeds max_locals']],
  ['Method expects a return value in p/Probe::run() @0', ['Void return in value method']],
  ['Duplicate interface Serializable in class Probe', ['Duplicate interface java/io/Serializable']],
  ['Multiple Code attributes in method Probe::run()', ['Multiple Code attributes']],
  ['Missing Code attribute in p/Probe::run() @0', ['Missing Code attribute']],
  ['Wrong Code attribute length in method Probe::run()', ['Wrong Code attribute length']],
  ['Wrong SourceFile attribute length in class Probe', ['Wrong SourceFile attribute length']],
  ['Operand stack underflow in p/Probe::run() @0', ['Operand stack underflow']],
  ['Operand stack underflow in p/Probe::a.b() @0', ['Operand stack underflow']]
]);

function matchesGuest(actual,expected) {
  if (alternatives.get(expected)?.includes(actual)) return true;
  if (/^(?:Illegal (?:field|method) name |Duplicate (?:field|method) name |Multiple SourceFile attributes)/.test(expected))
    return actual+' in class Probe'===expected;
  return false;
}

function canonical(encoded,id) {
  assert.equal(typeof encoded,'string',id);
  const bytes = Buffer.from(encoded,'base64');
  assert.equal(bytes.toString('base64'),encoded,'Invalid Base64 for '+id);
  return bytes;
}

/** Validate one complete stream, including separate model traversal and any early parse failure. */
export function assertParserOutput(stdout,{native=false}={}) {
  assert.equal(parserCases.length,127);
  assert.equal(new Set(parserCases.map(row=>row.id)).size,127);
  assert.equal(Buffer.byteLength(stdout)<=4*1024*1024,true);
  const lines = stdout.replaceAll('\r\n','\n').split('\n');
  let cursor = 0;
  function payload(prefix) {
    const line = lines[cursor++];
    assert.ok(line?.startsWith(prefix),'Expected '+prefix+' at line '+cursor);
    return canonical(line.slice(prefix.length),prefix);
  }
  const outcomes = [];
  for (const row of parserCases) {
    const {id,sha256,stage,bytes,model,messages} = row;
    const input = payload('PARSER_BYTES|'+id+'|');
    assert.equal(createHash('sha256').update(input).digest('hex'),sha256,'Input bytes for '+id);
    const raw = [];
    for (const route of ['bytes','model']) {
      if (route==='model' && model.startsWith('parse-')) continue;
      for (const [index,expected] of messages.entries()) {
        const prefix = 'PARSER_MESSAGE|'+id+'|'+route+'|'+index+'|';
        const actual = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(payload(prefix));
        if (native || !matchesGuest(actual,expected)) assert.equal(actual,expected,prefix);
        if (route==='bytes') raw.push(actual);
        else assert.equal(actual,raw[index],'Byte/model diagnostic mismatch for '+id);
      }
    }
    assert.equal(lines[cursor++],['CF_PARSER',id,stage,bytes,model].join('|'),'Observation for '+id);
    outcomes.push({id,sha256,stage,bytes,model,messages:[...messages]});
  }
  assert.deepEqual(lines.slice(cursor),['CLASSFILE_PARSER_OK|cases=127','']);
  return outcomes;
}
