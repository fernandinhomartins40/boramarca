# Assistente de voz Bora Marca (ESP32-S3)

Aparelho de balcão que:

- avisa em voz alta quando chega uma **Decisão** e escuta a resposta ("sim", "não", "às 10h");
- avisa a **próxima cliente** 10 minutos antes ("Em 10 minutos: Ana, unha em gel");
- responde perguntas da agenda: "quem é a próxima?", "tenho horário livre?", "tem mensagem nova?".

Para falar, aperte o botão (segure enquanto fala) ou diga a palavra de ativação. Toda a
inteligência fica na API. O aparelho grava, envia e toca a resposta. A transcrição (faster-whisper)
e a voz (piper, pt-BR) rodam no servidor do Bora Marca, sem custo por uso.

Protocolo: [`packages/shared/src/assistant.ts`](../../packages/shared/src/assistant.ts). API: `apps/api/src/modules/assistant`.

## Peças (≈ R$ 120)

| Peça                           | Observação                                                                  |
| ------------------------------ | --------------------------------------------------------------------------- |
| ESP32-S3-DevKitC-1 **N16R8**   | 16 MB de flash e 8 MB de PSRAM (obrigatório: o áudio gravado fica na PSRAM) |
| Microfone I2S **INMP441**      |                                                                             |
| Amplificador I2S **MAX98357A** |                                                                             |
| Alto-falante 4–8 Ω, 3 W        |                                                                             |
| Botão (opcional)               | O botão BOOT da placa já funciona                                           |
| Fonte USB-C 5 V / 2 A          |                                                                             |

## Ligações

| INMP441 | ESP32-S3 |     | MAX98357A | ESP32-S3         |
| ------- | -------- | --- | --------- | ---------------- |
| VDD     | 3V3      |     | VIN       | 5V               |
| GND     | GND      |     | GND       | GND              |
| SCK     | GPIO 5   |     | BCLK      | GPIO 15          |
| WS      | GPIO 4   |     | LRC       | GPIO 16          |
| SD      | GPIO 6   |     | DIN       | GPIO 7           |
| L/R     | GND      |     | GAIN      | sem ligar (9 dB) |

Os pinos podem ser trocados em [`src/config.h`](src/config.h). O LED RGB da placa mostra o estado:

| Cor      | Estado                                 |
| -------- | -------------------------------------- |
| Azul     | Sem Wi-Fi ou falando                   |
| Amarelo  | Esperando o código ser digitado no app |
| Verde    | Ouvindo                                |
| Violeta  | Pensando                               |
| Vermelho | Erro                                   |

## Gravar o firmware

```sh
pip install platformio
cd firmware/assistente
pio run -t upload        # compila e grava pela USB
pio device monitor       # registro (115200)
```

### Palavra de ativação

A palavra de ativação usa o **ESP-SR WakeNet** da Espressif, que roda no próprio chip: nenhum
áudio sai do aparelho antes dela. O modelo pronto e gratuito é **"Hi ESP"** (fala-se "rái ÉSPI").
Os modelos ficam na partição `model` e são gravados uma vez:

```sh
# srmodels.bin vem no pacote do Arduino-ESP32 (pioarduino):
#   ~/.platformio/packages/framework-arduinoespressif32-libs/esp32s3/esp_sr/srmodels.bin
pio pkg exec -p tool-esptoolpy -- esptool.py --chip esp32s3 write_flash 0xC10000 srmodels.bin
```

Para usar **"Ei, Bora Marca"** é preciso treinar um modelo próprio. A Espressif treina palavras sob
encomenda (serviço pago, prazo de semanas), ou dá para treinar de graça com o microWakeWord, mas aí
a palavra de ativação tem de ser reescrita para TensorFlow Lite Micro. Sem o modelo, desligue a
palavra de ativação com `#define BM_WAKE_WORD 0` em `config.h`, e o assistente funciona só pelo
botão.

## Primeiro uso

1. Ligue o aparelho. O LED fica azul.
2. **Wi-Fi:** no celular, conecte na rede **"Bora Marca Assistente"**. Vai abrir uma página. Se não
   abrir, acesse 192.168.4.1. Escolha o Wi-Fi do local e digite a senha.
3. **Vínculo:** o aparelho fala um código de 6 dígitos e o LED fica amarelo. No app Bora Marca:
   **Ajustes › Assistente de voz**, digite o código e toque em **Conectar**. O código vale por 10
   minutos; depois disso o aparelho pede outro sozinho.
4. Ele diz "Pronto! Assistente conectado."

**Desconectar:** no app, toque no aparelho e escolha **Desconectar**. Ele para na hora e volta a
pedir código.

**Começar do zero:** segure o botão por uns 20 segundos até o LED ficar vermelho. Isso apaga o Wi-Fi
e o vínculo.

## O que não foi testado

O firmware compila, mas não foi testado num aparelho montado. Antes de vender, confira numa placa
de verdade:

- o volume e o ganho do microfone (`MIC_GAIN`, `SPEAKER_VOLUME`);
- o fim da fala por silêncio (`SILENCE_END_MS`);
- a palavra de ativação com o ruído do salão.
