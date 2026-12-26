from io import BytesIO
from flask import Flask, request, send_file
from pptx import Presentation

app = Flask(__name__)


@app.post("/generate")
def generate():
    deck = Presentation()
    cover = deck.slides.add_slide(deck.slide_layouts[0])
    cover.shapes.title.text = request.get_json()["title"]
    output = BytesIO()
    deck.save(output)
    output.seek(0)
    return send_file(output, as_attachment=True, download_name="report.pptx")
