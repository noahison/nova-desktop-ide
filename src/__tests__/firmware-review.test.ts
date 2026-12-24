import { describe, expect, it } from "vitest";
import { reviewDebounceReadme, reviewDebounceSketch } from "../coding/firmware-review.js";

const GOOD = `int lastReading = HIGH;
int stableState = HIGH;
unsigned long lastDebounceMs = 0;
void loop() {
  int reading = digitalRead(2);
  if (reading != lastReading) lastDebounceMs = millis();
  if ((millis() - lastDebounceMs) > 40 && reading != stableState) {
    stableState = reading;
    if (stableState == LOW) digitalWrite(13, !digitalRead(13));
  }
  lastReading = reading;
}
`;

const HELD = `unsigned long lastButtonPress = 0;
void loop() {
  int buttonState = digitalRead(2);
  if (buttonState == LOW) {
    if (millis() - lastButtonPress > 40) {
      digitalWrite(13, !digitalRead(13));
      lastButtonPress = millis();
    }
  }
}
`;

describe("firmware debounce review", () => {
  it("accepts an edge-debounced sketch and rejects hold-to-toggle", () => {
    expect(reviewDebounceSketch(GOOD)).toBeNull();
    const debouncedEdge = `int buttonState = 0;
int lastButtonState = 0;
unsigned long lastDebounceTime = 0;
void loop() {
  buttonState = digitalRead(2);
  if (buttonState != lastButtonState) lastDebounceTime = millis();
  if ((millis() - lastDebounceTime) > 40) {
    if (buttonState != lastButtonState) {
      if (buttonState == LOW) digitalWrite(13, !digitalRead(13));
      lastButtonState = buttonState;
    }
  }
}
`;
    expect(reviewDebounceSketch(debouncedEdge)).toBeNull();
    expect(reviewDebounceSketch(HELD)).toMatch(/Flanke|LOW bleibt|millis/);
    const heldAfterEdge = `int lastButtonState = HIGH;
unsigned long lastDebounceTime = 0;
void loop() {
  int buttonState = digitalRead(2);
  if (buttonState != lastButtonState) lastDebounceTime = millis();
  if ((millis() - lastDebounceTime) > 40) {
    if (buttonState == LOW) digitalWrite(13, !digitalRead(13));
  }
  lastButtonState = buttonState;
}
`;
    expect(reviewDebounceSketch(heldAfterEdge)).toMatch(/LOW bleibt|rohen Flanke/);
    const immediateEdge = `unsigned long lastButtonState = HIGH;
void loop() {
  int buttonState = digitalRead(2);
  if (buttonState != lastButtonState) {
    lastButtonState = buttonState;
    if (buttonState == LOW) digitalWrite(13, !digitalRead(13));
  }
  unsigned long now = millis();
}
`;
    expect(reviewDebounceSketch(immediateEdge)).toMatch(/rohen Flanke|LOW bleibt/);
    const liveMiss = `unsigned long lastButtonState = HIGH;
void loop() {
  int buttonState = digitalRead(2);
  if (buttonState != lastButtonState) {
    lastButtonState = buttonState;
    if (buttonState == LOW) toggleLED();
  }
}
void toggleLED() {
  if (millis() > 40 && digitalRead(2) == LOW) digitalWrite(13, HIGH);
}
`;
    expect(reviewDebounceSketch(liveMiss)).toMatch(/rohen Flanke/);
    expect(reviewDebounceSketch("void loop(){ if(digitalRead(2)==LOW){ digitalWrite(13,HIGH); delay(40);} }")).toMatch(/millis/);
    const resetTimer = `void loop() {
  unsigned long lastDebounceTime = millis();
  if (millis() - lastDebounceTime > 40) digitalWrite(13, HIGH);
}
`;
    expect(reviewDebounceSketch(resetTimer)).toMatch(/jeder Schleife/);
  });

  it("rejects a README that describes the wrong LED behavior", () => {
    expect(reviewDebounceReadme("Die LED bleibt an, solange der Taster gehalten wird.", null)).toMatch(/README/);
    expect(reviewDebounceReadme("Jeder gültige Tastendruck schaltet die LED um. Entprellen mit millis.", null)).toBeNull();
  });
});
